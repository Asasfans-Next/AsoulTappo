<script setup lang="ts">
// Watching a race (protocol/PROTOCOL.md 团子赛跑): the page of the race's own window (RaceApp.vue; the browser preview
// floats it over the desk page, pet/RaceFrame.vue). The race page only takes bets and lists the past races; this is
// where a race is seen. It follows the live race (raceFeed.ts) or, with [replay], plays that finished race again on a
// clock of its own (race.ts replayTime), at 1× or 2×.
// The bar on top moves the window and says what is on: the map, live or a replay, the round. Under it the board
// (RaceTrack) fills the stage; beside it the field in the order it stands, each with its skill, its die's faces, how
// far along it is and my coins on it, and under those my bets. The strip under the board is the order of play, each
// tuanzi under its die: the opening's dice, then each round's five thrown together, the one whose turn it is raised.
// On a race with the order rolled for every round (setup.shuffle) each round from the second opens with dice for its
// order thrown as the opening's, the alpaca rolling too once it takes turns; then the seats slide into the order, and
// once the alpaca is out (setup.alpaca) it takes a seat of its own, its car over its die; the replay's bar marks where
// it hit someone.
// Between races the board shows the next race's map with the time to its start; at the finish the tuanzi fly from
// their squares onto a podium over the board.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { manifest } from "../../manifest";
import { economy } from "../../stores/economy";
import { parkTry } from "../../stores/park";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import { EASE_OUT } from "../../ui/motion";
import ParkCoin from "./ParkCoin.vue";
import RaceDie, { type Toss } from "./RaceDie.vue";
import carArt from "../../assets/park/alpaca-car.webp";
import RaceTrack from "./RaceTrack.vue";
import TuanziToken from "./TuanziToken.vue";
import { COIN_SMALL } from "./coin";
import {
  ALPACA, chinaDay, createStackStepper, cutOf, DICE_TOSS, driveTimes, FORM_NAMES, hits, KIND_NAMES, leaders,
  leadersBefore, momentOf, OPEN_ROLL_MS, openingAt, orderAt, orderDiceAt, pickupsOf, playhead, playLength, rankOf,
  replayAt, replayTime, ROUND, roundAt, roundDice, roundsOf, SKILL_NAMES, skillText, spots, staggered, stageOf,
  stepCursor, stepStart, timelineOf, trackOf, turnsOf, type Opening, type OrderRoll, type Playhead, type Race,
  type ReplayClock, type Turn,
} from "./race";
import { isFinished, isPlaying, raceClock, useRaceFeed } from "./raceFeed";

/** 2026-11-12 as 11月12日. */
function shortDay(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return m && d ? `${m}月${d}日` : day;
}

/** [replay]: the finished race to play, 0 for the live one. */
const props = defineProps<{ replay?: number }>();
const emit = defineEmits<{ close: []; drag: [e: PointerEvent] }>();

const CFG = computed(() => economy.value?.park?.race);
/** The members in manifest order: the lanes before a race's own are drawn. */
const MEMBERS = manifest.characters.map((c) => c.id);
/** How long the last round's cue stays up, ms. */
const CUE_MS = 2600;
/** The faces of the order's die. */
const ORDER_FACES = [1, 2, 3, 4, 5, 6];
const fmt = (n: number) => Math.abs(n).toLocaleString("en-US");
const character = (m: string) => manifest.characters.find((c) => c.id === m);
const nameOf = (m: string) => (m === ALPACA ? "羊驼" : character(m)?.name ?? m);
const colorOf = (m: string) => character(m)?.color;
const x = (n: number) => `×${n.toFixed(1)}`;

const replaying = ref(!!props.replay);
const feed = useRaceFeed({ scheduleOnly: () => replaying.value });
const { now, serverNow, race, loadError } = feed;
onMounted(feed.start);
onBeforeUnmount(feed.stop);

// ---------------------------------------------------------------- the race on the board
/** A finished race played again: the race, its day, clock, and seek count used to reset move animations. */
const played = ref<{ race: Race; day: string; clock: ReplayClock; n: number } | null>(null);
const playRate = ref<1 | 2>(1);
const paused = ref(false);
const boardPeek = ref(false);
const replayError = ref("");
let replayLoad = 0;
/** Asks for race [id] and plays it from its start; 0 goes back to the live race. */
async function load(id: number) {
  const request = ++replayLoad;
  clearScrub();
  replaying.value = !!id;
  replayError.value = "";
  paused.value = false;
  boardPeek.value = false;
  if (!id) {
    played.value = null;
    return;
  }
  const have = [race.value, feed.last.value].find((r) => r?.id === id && r.phase === "done" && r.moves?.length);
  let r = have ?? null;
  if (!r) {
    const reply = await parkTry<{ race: Race }>("GET", `/api/park/race/replay/${id}`);
    if (request !== replayLoad) return;
    if (!reply.ok) {
      replayError.value = reply.error.message;
      replaying.value = !!played.value;
      return;
    }
    r = reply.data.race;
  }
  played.value = {
    race: r, day: chinaDay(r.startsAt), clock: replayAt(r, 0, Date.now(), playRate.value), n: (played.value?.n ?? 0) + 1,
  };
}

/** The race on the board and its time: the replay's while one plays, else the live race at the server's time. */
const scrubAt = ref<number | null>(null);
const scrubbing = computed(() => scrubAt.value !== null);
const stage = computed(() => played.value?.race ?? race.value);
const stageNow = computed(() => {
  const p = played.value;
  if (!p) return serverNow.value;
  return scrubAt.value === null ? replayTime(p.race, p.clock, now.value) : p.race.startsAt * 1000 + scrubAt.value;
});
/** Playback rate for animations & dice throws (never 0, even while paused). */
const speed = computed(() => (played.value ? playRate.value : 1));
const playing = computed(() => isPlaying(stage.value, stageNow.value));
const finished = computed(() => isFinished(stage.value, stageNow.value));
const track = computed(() => trackOf(stage.value?.setup, CFG.value?.track ?? 24));
const trackKey = computed(() => (played.value ? `r${played.value.race.id}` : `live${race.value?.id ?? 0}`));

watch(finished, (done) => {
  if (done) {
    if (!scrubbing.value) paused.value = false;
  }
  else boardPeek.value = false;
});
watch(() => stage.value?.id, () => {
  boardPeek.value = false;
});

/** Moves the replay to [from] ms into the race (0: from the start, the end: its result). */
function seek(from: number) {
  const p = played.value;
  if (!p) return;
  boardPeek.value = false;
  const end = playLength(p.race);
  const clamped = Math.max(0, Math.min(end, from));
  if (clamped >= end) paused.value = false;
  const effSpeed = paused.value && clamped < end ? 0 : playRate.value;
  played.value = { ...p, clock: replayAt(p.race, clamped, Date.now(), effSpeed), n: p.n + 1 };
}
/** Plays the replay at [k]×, on from where it is. */
function setSpeed(k: 1 | 2) {
  playRate.value = k;
  const p = played.value;
  if (!p) return;
  const at = replayTime(p.race, p.clock, Date.now()) - p.race.startsAt * 1000;
  played.value = { ...p, clock: replayAt(p.race, at, Date.now(), paused.value ? 0 : k) };
}
function togglePause() {
  const p = played.value;
  if (!p || finished.value) return;
  const at = replayTime(p.race, p.clock, Date.now()) - p.race.startsAt * 1000;
  paused.value = !paused.value;
  played.value = { ...p, clock: replayAt(p.race, at, Date.now(), paused.value ? 0 : playRate.value) };
}
/** Where ← and → go: each step's start and, on a race with the alpaca, each of its drives', in time order. */
function seekPoints(r: Race): number[] {
  const out = (r.moves ?? []).map((_, i) => stepStart(r, i));
  for (const b of timelineOf(r)?.beats ?? []) if (b.kind === "drive") out.push(b.at);
  return out.sort((a, b) => a - b);
}
function stepSeek(dir: -1 | 1) {
  const p = played.value;
  if (!p || !p.race.moves?.length) return;
  const at = replayTime(p.race, p.clock, Date.now()) - p.race.startsAt * 1000;
  const points = seekPoints(p.race);
  if (dir > 0) seek(points.find((x) => x > at + 80) ?? playLength(p.race));
  else seek([...points].reverse().find((x) => x < at - 280) ?? 0);
}
const canReplayStage = computed(() => finished.value && !!stage.value?.moves?.length);
function replayStage() {
  boardPeek.value = false;
  paused.value = false;
  if (played.value) seek(0);
  else if (stage.value) void load(stage.value.id);
}
const toEnd = () => played.value && seek(playLength(played.value.race));
const progress = computed(() => {
  const p = played.value;
  return p ? Math.min(1, (stageNow.value - p.race.startsAt * 1000) / Math.max(1, playLength(p.race))) : 0;
});
/**
 * Key moments along the replay timeline (skills, portals, flips, lead changes and the alpaca hitting someone) for
 * quick visual scrubbing.
 */
const replayMarks = computed(() => {
  const r = played.value?.race;
  if (!r?.start || !r.moves?.length) return [];
  const total = playLength(r);
  if (total <= 0) return [];
  const tl = timelineOf(r);
  const run = tl ? { race: r, track: trackOf(r.setup, CFG.value?.track ?? 24) } : undefined;
  const lead = leaders(r.start, r.moves, run);
  const before = run ? leadersBefore(r.start, r.moves, run) : null;
  const out: { at: number; pct: number; label: string; kind: "skill" | "lead" | "special" | "car" }[] = [];
  const pctOf = (at: number) => Math.min(97, Math.max(3, (at / total) * 100));
  r.moves.forEach((s, i) => {
    const at = stepStart(r, i);
    const pct = pctOf(at);
    const rNo = Math.floor(i / ROUND) + 1;
    const cut = cutOf(r, i);
    const m = momentOf(s, before ? before[i]! : i ? lead[i - 1] : r.start![0], lead[i]);
    if (cut) {
      const sk = r.setup.skills?.[cut.m];
      out.push({ at, pct, kind: "skill", label: `第 ${rNo} 轮 · ${nameOf(cut.m)} ${sk ? SKILL_NAMES[sk.id] ?? "" : ""}`.trim() });
    } else if (s.square === "portal" || s.square === "flip") {
      out.push({ at, pct, kind: "special", label: `第 ${rNo} 轮 · ${nameOf(s.m)} ${s.square === "portal" ? "传送门" : "翻转"}` });
    } else if (m?.kind === "lead") {
      out.push({ at, pct, kind: "lead", label: `第 ${rNo} 轮 · ${nameOf(m.m)} 领先` });
    }
  });
  // The alpaca's drives that reached someone not yet riding it, at the start of their turn.
  const picks = run ? pickupsOf(r, run.track) : [];
  for (const b of tl?.beats ?? []) {
    const d = b.kind === "drive" ? r.drives?.[b.i] : undefined;
    const hit = d ? picks[b.i]?.filter((x) => x.sq < d.from).flatMap((x) => x.stack) ?? [] : [];
    if (d && hit.length) out.push({ at: b.at, pct: pctOf(b.at), kind: "car", label: `第 ${d.r + 1} 轮 · 羊驼创到 ${hit.map(nameOf).join("、")}` });
  }
  out.sort((a, b) => a.at - b.at);
  // Keep markers spaced enough to read cleanly on the bar.
  return out.filter((mk, idx, arr) => idx === 0 || mk.pct - arr[idx - 1]!.pct >= 4.5);
});
let scrub: { pointerId: number; left: number; width: number; x: number; length: number } | null = null;
let scrubFrame = 0;
function previewScrub() {
  scrubFrame = 0;
  if (!scrub) return;
  const u = Math.max(0, Math.min(1, (scrub.x - scrub.left) / scrub.width));
  scrubAt.value = u * scrub.length;
}
function clearScrub() {
  cancelAnimationFrame(scrubFrame);
  scrubFrame = 0;
  scrub = null;
  scrubAt.value = null;
}
function onProgressDown(e: PointerEvent) {
  if (e.button !== 0 || scrub || !played.value) return;
  const target = e.currentTarget as HTMLElement;
  const { left, width } = target.getBoundingClientRect();
  if (!width) return;
  e.stopPropagation();
  e.preventDefault();
  target.setPointerCapture?.(e.pointerId);
  scrub = { pointerId: e.pointerId, left, width, x: e.clientX, length: playLength(played.value.race) };
  boardPeek.value = false;
  previewScrub();
}
function onProgressMove(e: PointerEvent) {
  if (!scrub || scrub.pointerId !== e.pointerId) return;
  scrub.x = e.clientX;
  if (!scrubFrame) scrubFrame = requestAnimationFrame(previewScrub);
}
function onProgressEnd(e: PointerEvent) {
  if (!scrub || scrub.pointerId !== e.pointerId) return;
  if (e.type === "pointerup") scrub.x = e.clientX;
  cancelAnimationFrame(scrubFrame);
  previewScrub();
  const at = scrubAt.value;
  clearScrub();
  if (at !== null) seek(at);
}
watch(() => props.replay ?? 0, load, { immediate: true });
onBeforeUnmount(() => { replayLoad++; clearScrub(); });
/** The live race is under way while a replay plays: a key goes to it. */
const liveOn = computed(() => !!played.value && feed.live.value);

/** What is over the board: nothing while a race runs or while inspecting the final board, the wait, or the podium. */
const view = computed<"run" | "wait" | "podium" | "board">(() => {
  if (finished.value) return boardPeek.value ? "board" : "podium";
  if (played.value || playing.value || stage.value?.phase === "starting") return "run";
  return "wait";
});
const wait = computed(() => {
  const r = race.value;
  const t = serverNow.value / 1000;
  if (r?.phase === "void") return { label: "本场取消", time: "" };
  if (r?.phase === "betting") return { label: "下注中", time: raceClock(r.startsAt - t) };
  const next = feed.data.value?.nextAt;
  return next ? { label: "下一场", time: raceClock(next - t) } : null;
});

// ---------------------------------------------------------------- the field as it stands
const head = computed(() => {
  const r = stage.value;
  return r?.start && r.moves?.length ? playhead(r, stageNow.value) : null;
});
const cursor = computed<ReturnType<typeof stepCursor> | null>((prev) => head.value && stepCursor(head.value, prev));
const stepStacks = createStackStepper();
const stacks = computed(() => {
  const r = stage.value;
  const at = cursor.value;
  if (!r?.start || !r.moves || !at) return null;
  // On a race with the alpaca its drives so far play in between the steps.
  const run = timelineOf(r) ? { race: r, driven: at.driven ?? 0, track: track.value } : undefined;
  return stepStacks(r.start, r.moves, at.completed, at.partial, run);
});
/*
 * The lists below move their rows when the order changes (TransitionGroup). A list that draws again while its rows
 * are on the way starts their move afresh from where they are, so what the lists read must keep reference identity
 * whenever its displayed values are unchanged.
 */
interface FieldState { order: string[]; squares: Record<string, number>; led: boolean }
/** First to last (the ranking once it is in, the board's order while it runs, the lanes before), and each one's square. */
const field = computed<FieldState>((prev) => {
  const r = stage.value;
  const st = stacks.value;
  const order = finished.value && r?.ranking ? r.ranking : st ? rankOf(st) : r?.start ?? MEMBERS;
  const squares: Record<string, number> = {};
  let sqCount = 0;
  if (st) {
    for (const [m, s] of Object.entries(spots(st))) {
      squares[m] = s.square;
      sqCount += 1;
    }
  }
  const led = !!st;
  if (
    prev
    && prev.led === led
    && prev.order.length === order.length
    && prev.order.every((m, i) => m === order[i])
    && Object.keys(prev.squares).length === sqCount
    && order.every((m) => prev.squares[m] === squares[m])
  ) {
    return prev;
  }
  return { order, squares, led };
});
const order = computed(() => field.value.order);
const squares = computed(() => field.value.squares);
/** How far along [m] is, 0 to 1, and its square readout on the side card. */
const along = (m: string) => (finished.value && order.value[0] === m ? 1 : Math.min(1, (squares.value[m] ?? 0) / track.value));
function sqLabel(m: string): string {
  const sq = squares.value[m] ?? 0;
  if ((finished.value && order.value[0] === m) || sq >= track.value) return "终";
  return `${sq}/${track.value}`;
}
const skillOf = (m: string) => stage.value?.setup.skills?.[m];
/** A member's skill, or its form on races from before skills: the name and what it does. */
function traitOf(m: string): { name: string; text: string } | null {
  const skill = skillOf(m);
  if (skill) return { name: SKILL_NAMES[skill.id] ?? skill.id, text: skillText(skill) };
  const form = stage.value?.setup.forms?.[m];
  return form ? { name: FORM_NAMES[form] ?? form, text: "" } : null;
}
const diceOf = (m: string) => stage.value?.setup.dice?.[m] ?? CFG.value?.dice ?? [];
const mineOn = (m: string) => stage.value?.mine.filter((b) => b.member === m).reduce((n, b) => n + b.coins, 0) ?? 0;
const backedMembers = computed(() => [...new Set((stage.value?.mine ?? []).map((b) => b.member))]);

// ---------------------------------------------------------------- the order of play and its dice
/** The opening (the dice for the order) while it plays. */
const opening = computed(() => (stage.value && playing.value ? openingAt(stage.value, stageNow.value) : null));
/** A round's dice for its order while they play and while the field lines up after them (setup.shuffle). */
const orderDice = computed(() => (stage.value && playing.value && !opening.value ? orderDiceAt(stage.value, head.value) : null));
/**
 * The order of play: the manifest's until the opening has settled it; none for a race from before the opening. On a
 * race with the order drawn every round, the round's from its change of order on, the alpaca's seat among them once it
 * is out.
 */
const seats = computed<string[]>((prev) => {
  const r = stage.value;
  let out = r?.order || !r?.moves ? MEMBERS : [];
  if (r?.order && (!opening.value || opening.value.lined)) out = (playing.value && orderAt(r, stageNow.value)) || r.order;
  return prev && prev.length === out.length && prev.every((m, i) => m === out[i]) ? prev : out;
});
/** A seat's die: its face, keyed so each throw remounts it once; the throw while it is in the air. */
interface SeatDie { key: string; face: number; toss: Toss | null; out: boolean }
/**
 * A member's die in rounds of dice for an order ([o] of [rolls], each tumbling for [tumble]): the face it shows, keyed
 * by [tag] and the round it was last thrown in; the throw while its round is in the air (staggered among those
 * throwing), dimmed once its place is settled.
 */
function orderDie(m: string, o: Opening, rolls: OrderRoll[][], tumble: number, tag: string, seed: number): SeatDie | null {
  if (o.round < 0) return null;
  const k = o.rolling.indexOf(m);
  let thrown = o.round;
  while (thrown > 0 && !rolls[thrown]!.some((r) => r.m === m)) thrown--;
  if (k >= 0 && o.tumbling) {
    const face = rolls[o.round]![k]!.face;
    const { delay, ms } = staggered(tumble, k, o.rolling.length);
    const toss = reducedMotion.value || scrubbing.value
      ? null : { ms, delay, at: o.since, pool: ORDER_FACES, seed, height: 95 };
    return { key: `${m}${tag}${thrown}`, face, toss, out: false };
  }
  return { key: `${m}${tag}${thrown}`, face: o.faces[m] ?? 0, toss: null, out: k < 0 && !o.lined };
}
/** A member's die in the opening. */
function openingDie(m: string): SeatDie | null {
  const o = opening.value;
  const rolls = stage.value?.rolls;
  return o && rolls ? orderDie(m, o, rolls, OPEN_ROLL_MS, "o", MEMBERS.indexOf(m)) : null;
}
/** A die in a round's dice for its order, the alpaca's among them. */
function roundOrderDie(m: string): SeatDie | null {
  const o = orderDice.value;
  const rolls = o && stage.value?.orderRolls?.[o.r];
  return o && rolls ? orderDie(m, o, rolls, o.tumble, `s${o.r}.`, o.r * 8 + MEMBERS.indexOf(m) + 1) : null;
}
/** The round whose dice are out, once the opening is over; none while a round's dice for its order play. */
const round = computed(() => (stage.value?.moves && playing.value && !opening.value && !orderDice.value
  ? roundAt(stage.value, stageNow.value) : null));
/** On a race with the alpaca: when each of its drives starts, ms after startsAt. */
const driveStarts = computed(() => {
  const r = stage.value;
  const out: number[] = [];
  for (const b of (r && timelineOf(r)?.beats) ?? []) if (b.kind === "drive") out[b.i] = b.at;
  return out;
});
/** Whether turn [x] of the round on show is over at [h]: its step done, or its drive begun and no longer under way. */
function turnDone(r: Race, h: Playhead | null, x: Turn | undefined): boolean {
  if (!h || !x) return false;
  if (x.step !== undefined) return x.step < h.done && h.current !== x.step;
  if (x.drive === undefined) return false;
  const at = driveStarts.value[x.drive];
  return at !== undefined && stageNow.value - r.startsAt * 1000 >= at && h.drive?.k !== x.drive;
}
/**
 * A member's die in a round: the five thrown together at the round's start (staggered, landing by DICE_TOSS of
 * rollMs), lying in the row after; dimmed once its move is done.
 */
function roundDie(m: string): SeatDie | null {
  const r = stage.value;
  const ra = round.value;
  if (!r || !ra) return null;
  const dice = roundDice(r, ra.round);
  const k = dice.findIndex((d) => d.m === m);
  if (k < 0) return null;
  const len = (r.rollMs ?? 0) * DICE_TOSS;
  const { delay, ms } = staggered(len, k, dice.length);
  const pool = m === ALPACA ? r.setup.alpaca?.dice ?? ORDER_FACES : diceOf(m);
  const toss = reducedMotion.value || scrubbing.value || ra.since >= len
    ? null
    : { ms, delay, at: ra.since, pool, seed: ra.round * ROUND + k, height: 110 };
  const i = ra.round * ROUND + k;
  const done = r.orders
    ? turnDone(r, head.value, turnsOf(r, ra.round)[k])
    : !!head.value && i < (r.moves?.length ?? 0) && i < head.value.done && head.value.current !== i;
  return { key: `${m}r${ra.round}`, face: dice[k].face, toss, out: done };
}
/** The throws in the air, by member: read as a die comes up and not followed, since they change with every tick. */
const tosses: { now: Record<string, Toss | null> } = { now: {} };
interface SeatDieView { m: string; key: string; face: number; out: boolean; air: boolean }
/** A seat's die as the row shows it; `air`: its throw is in `tosses`. */
const seatDice = computed<Record<string, SeatDieView | null>>((prev) => {
  const air: Record<string, Toss | null> = {};
  const next: Record<string, SeatDieView | null> = {};
  const list = seats.value;
  for (const m of list) {
    const d = opening.value ? openingDie(m) : orderDice.value ? roundOrderDie(m) : roundDie(m);
    air[m] = d?.toss ?? null;
    next[m] = d ? { m, key: d.key, face: d.face, out: d.out, air: !!d.toss } : null;
  }
  tosses.now = air;
  if (prev && Object.keys(prev).length === list.length) {
    let same = true;
    for (const m of list) {
      const a = prev[m];
      const b = next[m];
      if (a === b) continue;
      if (!a || !b || a.key !== b.key || a.face !== b.face || a.out !== b.out || a.air !== b.air) {
        same = false;
        break;
      }
    }
    if (same) return prev;
  }
  return next;
});
/** Whose turn it is in the step or the alpaca's drive under way, and whether it still waits for its die. */
const mover = computed(() => {
  const r = stage.value;
  const h = head.value;
  if (h?.drive) return ALPACA;
  return r?.moves && h && h.current >= 0 ? r.moves[h.current].m : "";
});
const moverWaits = computed(() => {
  const r = stage.value;
  const h = head.value;
  if (r && h?.drive) return h.drive.ms < driveTimes(r, h.drive.k).glideAt;
  return !!mover.value && !!h && stageOf(h.part) !== "walk";
});
/** The last round is under way, and its opening cue. */
const inFinalRound = computed(() => {
  const r = stage.value;
  const ra = round.value;
  return !!r && !!ra && roundsOf(r) >= 2 && ra.round === roundsOf(r) - 1;
});
const lastRound = computed(() => inFinalRound.value && (round.value?.since ?? Infinity) < CUE_MS);
/**
 * Turn-rhythm pips inside the current round, five (six with the alpaca): which seats have moved, and whose turn is
 * active.
 */
const roundPips = computed<("done" | "now" | "todo")[]>(() => {
  const r = stage.value;
  const ra = round.value;
  const h = head.value;
  if (!r?.moves || !ra || !h) return [];
  if (r.orders) {
    return turnsOf(r, ra.round).map((x) => {
      if ((x.step !== undefined && h.current === x.step) || (x.drive !== undefined && h.drive?.k === x.drive)) return "now";
      return turnDone(r, h, x) ? "done" : "todo";
    });
  }
  const base = ra.round * ROUND;
  return Array.from({ length: ROUND }, (_, k) => {
    const idx = base + k;
    if (h.current === idx) return "now";
    if (idx < h.done && idx < r.moves!.length) return "done";
    return "todo";
  });
});
/** What the bar says is on: in replays includes total rounds (already settled); in live avoids spoiling the end round. */
const status = computed(() => {
  if (finished.value) return view.value === "board" ? "终局赛道" : "本场名次";
  if (opening.value) return "掷骰定序";
  if (orderDice.value) return `第 ${orderDice.value.r + 1} 轮 · 掷骰定序`;
  if (round.value && stage.value) {
    const cur = round.value.round + 1;
    if (played.value) return `第 ${cur}/${roundsOf(stage.value)} 轮`;
    return inFinalRound.value ? `第 ${cur} 轮 · 冲线` : `第 ${cur} 轮`;
  }
  return "";
});

// ---------------------------------------------------------------- my bets and the result
/** My bets on the race on the board, one a selection: the coins in all, and whether it won once the race is run. */
const tickets = computed(() => {
  const r = stage.value;
  const out: { key: string; kind: string; member: string; odds: number[]; coins: number; won: boolean }[] = [];
  for (const b of r?.mine ?? []) {
    const key = `${b.kind}${b.member}`;
    const t = out.find((o) => o.key === key);
    if (t) {
      t.coins += b.coins;
      if (!t.odds.includes(b.odds)) t.odds.push(b.odds);
    } else out.push({ key, kind: KIND_NAMES[b.kind], member: b.member, odds: [b.odds], coins: b.coins, won: finished.value && !!r?.ranking && hits(b.kind, b.member, r.ranking) });
  }
  for (const t of out) t.odds.sort((a, b) => b - a);
  return out;
});
const oddsList = (odds: number[]) =>
  (odds.length > 2 ? `×${odds[0].toFixed(1)}–${odds[odds.length - 1].toFixed(1)}` : odds.map(x).join(" "));
const ranking = computed(() => (finished.value ? stage.value?.ranking ?? [] : []));
/** A place lights up when one of my bets on the tuanzi in it won; one I bet on that won nothing greys out. */
function lit(place: number): boolean {
  const m = ranking.value[place];
  return !!m && !!stage.value?.mine.some((b) => b.member === m && hits(b.kind, b.member, ranking.value));
}
const missed = (place: number) => !!stage.value?.mine.some((b) => b.member === ranking.value[place]) && !lit(place);
const won = computed(() => (finished.value ? stage.value?.result?.won ?? 0 : 0));

// ---------------------------------------------------------------- the finish
/*
 * At the finish each tuanzi flies from its square on the board onto the podium (FLIP), the steps rising under them.
 * Without motion the podium is simply there.
 */
const stageEl = ref<HTMLElement | null>(null);
let flipFrom: Map<string, DOMRect> | null = null;
watch(view, (to, from) => {
  flipFrom = null;
  if ((from !== "run" && from !== "board") || to !== "podium" || reducedMotion.value || scrubbing.value || !stageEl.value) return;
  flipFrom = new Map();
  for (const el of stageEl.value.querySelectorAll<HTMLElement>(".tz[data-m]")) {
    const token = el.querySelector(".tuanzi-token");
    if (token) flipFrom.set(el.dataset.m!, token.getBoundingClientRect());
  }
  void nextTick(flyToPodium);
}, { flush: "pre" });

function flyToPodium() {
  const from = flipFrom;
  flipFrom = null;
  const root = stageEl.value?.querySelector<HTMLElement>(".podium");
  if (!from || !root) return;
  root.querySelectorAll<HTMLElement>(".place").forEach((place, i) => {
    const token = place.querySelector<HTMLElement>("[data-m]");
    const was = token && from.get(token.dataset.m!);
    if (token && was) {
      const to = token.getBoundingClientRect();
      if (to.width) {
        const move = `translate(${was.left - to.left}px, ${was.top - to.top}px) scale(${was.width / to.width})`;
        token.animate([{ transform: move, transformOrigin: "0 0" }, { transform: "none", transformOrigin: "0 0" }],
          { duration: 720, delay: i * 70, easing: EASE_OUT, fill: "backwards" });
      }
    }
    place.querySelector<HTMLElement>(".step")?.animate(
      [{ transform: "scaleY(0)", transformOrigin: "50% 100%" }, { transform: "none", transformOrigin: "50% 100%" }],
      { duration: 520, delay: 160 + i * 70, easing: EASE_OUT, fill: "backwards" },
    );
    place.querySelector<HTMLElement>(".podium-crown")?.animate(
      [{ opacity: 0, transform: "scale(0.35) translateY(8px)" }, { opacity: 1, transform: "none" }],
      { duration: 420, delay: 520, easing: EASE_OUT, fill: "backwards" },
    );
  });
}

function onBarDown(e: PointerEvent) {
  if (e.button === 0 && !(e.target as HTMLElement).closest("button, [data-no-bar-drag]")) emit("drag", e);
}
// Escape closes it, and only it; replay & post-race board shortcuts stay local to the watch window.
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.stopPropagation();
    emit("close");
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (finished.value && (e.key === "b" || e.key === "B") && !e.repeat) {
    e.preventDefault();
    e.stopPropagation();
    boardPeek.value = !boardPeek.value;
    return;
  }
  if (!played.value) return;
  if (e.key === " " && !e.repeat && !(e.target as HTMLElement | null)?.closest("button")) {
    e.preventDefault();
    e.stopPropagation();
    if (finished.value) replayStage();
    else togglePause();
  } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    e.stopPropagation();
    stepSeek(e.key === "ArrowLeft" ? -1 : 1);
  }
}
onMounted(() => window.addEventListener("keydown", onKey, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));
</script>

<template>
  <section class="watch" :class="{ calm: reducedMotion }" aria-label="团子赛跑">
    <div class="sheet">
    <header class="bar" @pointerdown="onBarDown">
      <h1>团子赛跑</h1>
      <span v-if="stage?.setup.map" class="map">{{ stage.setup.map.name }}</span>
      <span v-if="played" class="mode"><Icon name="play" :size="12" />回放 {{ shortDay(played.day) }}</span>
      <span v-else-if="view === 'run'" class="mode live"><i class="dot" aria-hidden="true"></i>直播</span>
      <span v-if="status" class="round" :class="{ final: inFinalRound && view === 'run' }">
        <span>{{ status }}</span>
        <span v-if="roundPips.length && view === 'run'" class="round-pips" aria-hidden="true">
          <i v-for="(p, pi) in roundPips" :key="pi" :class="p"></i>
        </span>
      </span>
      <span class="grow"></span>
      <template v-if="played">
        <div
          class="progress-wrap" data-no-bar-drag role="slider" aria-label="回放进度"
          :aria-valuemin="0" :aria-valuemax="100" :aria-valuenow="Math.round(progress * 100)"
          @pointerdown="onProgressDown" @pointermove="onProgressMove" @pointerup="onProgressEnd"
          @pointercancel="onProgressEnd" @lostpointercapture="onProgressEnd"
        >
          <i class="progress" aria-hidden="true"><i :style="{ width: `${progress * 100}%` }"></i></i>
          <i
            v-for="(mk, mi) in replayMarks" :key="mi" class="mark" :class="mk.kind"
            :style="{ left: `${mk.pct}%` }" :title="mk.label"
          ></i>
        </div>
        <button
          v-if="!finished" type="button" class="ui-btn small ghost icon-key"
          :aria-label="paused ? '继续' : '暂停'" :title="paused ? '继续' : '暂停'" @click="togglePause"
        >
          <Icon :name="paused ? 'play' : 'pause'" :size="15" />
        </button>
        <button
          type="button" class="ui-btn small ghost speed-key" :class="{ on: playRate === 2 }" :aria-pressed="playRate === 2"
          @click="setSpeed(playRate === 2 ? 1 : 2)"
        >2×</button>
        <button v-if="!finished" type="button" class="ui-btn small ghost icon-key" aria-label="跳到结果" title="跳到结果" @click="toEnd">
          <Icon name="skip" :size="16" />
        </button>
        <button v-else type="button" class="ui-btn small ghost icon-key" aria-label="再看一遍" title="再看一遍" @click="replayStage">
          <Icon name="refresh" :size="16" />
        </button>
        <button v-if="liveOn" type="button" class="ui-btn small live-key" @click="load(0)">
          <i class="dot" aria-hidden="true"></i>直播
        </button>
      </template>
      <template v-else-if="finished">
        <button
          type="button" class="ui-btn small ghost bar-toggle" :aria-pressed="boardPeek"
          @click="boardPeek = !boardPeek"
        >
          <Icon :name="boardPeek ? 'crown' : 'grid'" :size="14" /><span>{{ boardPeek ? "领奖台" : "查看终局" }}</span>
        </button>
        <button v-if="canReplayStage" type="button" class="ui-btn small ghost bar-toggle" @click="replayStage">
          <Icon name="refresh" :size="14" /><span>回放</span>
        </button>
      </template>
      <button type="button" class="ui-btn small ghost icon-key" aria-label="关闭" @click="emit('close')"><Icon name="close" :size="16" /></button>
    </header>

    <div ref="stageEl" class="stage">
      <RaceTrack
        :key="trackKey" class="lap" :class="{ behind: view === 'podium' }" :race="stage" :t="stageNow" :rate="speed"
        :paused="paused" :seek="played?.n" :scrubbing="scrubbing" :backed="backedMembers" :track="track" :members="MEMBERS"
        :caption="stage?.setup.map?.name" :cleared="view === 'podium'"
      />
      <p v-if="loadError || replayError" class="ui-error note" role="alert">{{ replayError || loadError }}</p>
      <Transition name="card">
        <div v-if="view === 'wait' && wait" class="card wait" role="status">
          <small>{{ wait.label }}</small>
          <b v-if="wait.time">{{ wait.time }}</b>
        </div>
        <div v-else-if="view === 'podium'" class="card result">
          <ol class="podium" aria-label="本场名次">
            <li
              v-for="(m, i) in ranking" :key="m" class="place" :class="[`p${i + 1}`, { lit: lit(i), missed: missed(i) }]"
              :title="`${i + 1}. ${nameOf(m)}`"
            >
              <span class="figure">
                <Icon v-if="i === 0" class="podium-crown" name="crown" :size="24" />
                <TuanziToken :member="m" :size="i === 0 ? 72 : i < 3 ? 48 : 32" :grey="missed(i)" :data-m="m" />
              </span>
              <span class="step">{{ i + 1 }}</span>
            </li>
          </ol>
          <p v-if="won > 0" class="net" role="status" :aria-label="`+${fmt(won)} 驼币`">
            <ParkCoin class="net-coin" fill :tilt="false" /><b>+{{ fmt(won) }}</b>
          </p>
          <p v-if="!played && wait?.time" class="next">{{ wait.label }} <b>{{ wait.time }}</b></p>
          <div class="result-actions">
            <button type="button" class="ui-btn small" @click="boardPeek = true">
              <Icon name="grid" :size="14" /><span>查看终局</span>
            </button>
            <button v-if="canReplayStage" type="button" class="ui-btn small primary" @click="replayStage">
              <Icon name="refresh" :size="14" /><span>{{ played ? "再看一遍" : "回放本场" }}</span>
            </button>
          </div>
        </div>
      </Transition>
    </div>

    <aside class="side">
      <TransitionGroup tag="ol" name="rank" class="field" aria-label="名次">
        <li v-for="(m, i) in order" :key="m" class="runner" :class="{ turn: mover === m, first: i === 0 && field.led }">
          <b class="no">{{ i + 1 }}</b>
          <TuanziToken class="face" :member="m" :size="48" />
          <span class="who">
            <span class="line">
              <i class="hue" :style="{ background: colorOf(m) }" aria-hidden="true"></i>
              <span class="name">{{ nameOf(m) }}</span>
              <span v-if="traitOf(m)" class="trait" :title="traitOf(m)!.text || undefined">{{ traitOf(m)!.name }}</span>
            </span>
            <span v-if="skillOf(m)" class="does">{{ traitOf(m)!.text }}</span>
            <span class="along-row">
              <i class="along" aria-hidden="true"><i :style="{ width: `${along(m) * 100}%` }"></i></i>
              <small v-if="field.led || finished" class="sq-num">{{ sqLabel(m) }}</small>
            </span>
          </span>
          <span class="tail">
            <span class="form" :aria-label="`骰子 ${diceOf(m).join(' ')}`">
              <RaceDie v-for="(f, k) in diceOf(m)" :key="k" :face="f" :color="colorOf(m)" />
            </span>
            <span v-if="mineOn(m)" class="mine"><img :src="COIN_SMALL" alt="" draggable="false" />{{ mineOn(m) }}</span>
          </span>
        </li>
      </TransitionGroup>
      <ul v-if="tickets.length" class="tickets" aria-label="我的押注">
        <li v-for="t in tickets" :key="t.key" class="ticket" :class="{ won: t.won }">
          <span class="ticket-paper">
            <i class="perf" aria-hidden="true"></i>
            <TuanziToken :member="t.member" :size="24" />
            <small>{{ t.kind }}</small><b>{{ oddsList(t.odds) }}</b>
            <span class="coin"><img :src="COIN_SMALL" alt="" draggable="false" />{{ t.coins }}</span>
          </span>
        </li>
      </ul>
    </aside>

    <footer class="deck">
      <TransitionGroup v-if="seats.length && view === 'run'" tag="ol" name="seat" class="lineup" aria-label="出场顺序">
        <li
          v-for="m in seats" :key="m" class="seat"
          :class="{ turn: mover === m, waiting: mover === m && moverWaits, done: !!seatDice[m]?.out }" :title="nameOf(m)"
        >
          <span class="slot">
            <RaceDie
              v-if="seatDice[m]" :key="`${seatDice[m]!.key}-${played?.n ?? 0}-${scrubbing}`" class="seat-die" :class="{ out: seatDice[m]!.out }"
              :face="seatDice[m]!.face!" :toss="seatDice[m]!.air ? tosses.now[m] : null" :color="colorOf(m)"
              :paused="paused" :rate="speed"
            />
          </span>
          <span class="head" :class="{ car: m === ALPACA }">
            <img v-if="m === ALPACA" :src="carArt" alt="" draggable="false" /><TuanziToken v-else :member="m" :size="48" />
          </span>
        </li>
      </TransitionGroup>
      <div v-else-if="view === 'board'" class="board-dock" role="toolbar" aria-label="终局查看">
        <span class="dock-label">终局赛道</span>
        <button type="button" class="ui-btn small" @click="boardPeek = false">
          <Icon name="crown" :size="14" /><span>领奖台</span>
        </button>
        <button v-if="canReplayStage" type="button" class="ui-btn small primary" @click="replayStage">
          <Icon name="refresh" :size="14" /><span>{{ played ? "再看一遍" : "回放本场" }}</span>
        </button>
      </div>
      <p v-if="lastRound" class="cue" role="status">最后一轮</p>
    </footer>
    </div>
  </section>
</template>

<style scoped>
/*
 * The window's face: the bar across the top, the board's stage with the order of play under it, the field down the
 * right. It fills its box (the window, or the preview's frame) and is the size container the parts follow.
 */
.watch {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: var(--radius-l);
  background: var(--c-50);
  --paper: 1;
  font-family: var(--font);
  color: var(--ink);
  container: watch / size;
}
.sheet {
  display: grid;
  grid-template: "bar bar" 46px "stage side" minmax(0, 1fr) "deck side" 104px / minmax(0, 1fr) 286px;
  height: 100%;
}

/* ---- the bar: coral, the window's handle */
.bar {
  grid-area: bar;
  position: relative;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 8px 0 18px;
  background: var(--grad-sky);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 1px 0 rgba(var(--c-900-rgb), 0.12);
  user-select: none;
}
/* The Aulos look: the bar is a night band (ui/tokens.css); what sat on it in white glass is in faint white here. */
:root[data-theme="aulos"] .bar {
  background: var(--night-band);
  --paper: 1;
  color: var(--ink-paper);
  box-shadow: var(--night-band-rim), 0 1px 0 rgb(0 0 0 / 0.5);
}
:root[data-theme="circus"] .bar {
  background: var(--velvet-band);
  --paper: 1;
  color: var(--on-ink);
  box-shadow: var(--velvet-band-rim), 0 1px 0 rgb(0 0 0 / 0.5);
}
:root[data-theme="circus"] .bar h1,
:root[data-theme="circus"] .bar .ghost:not(:hover, :active, .on, [aria-pressed="true"]) {
  color: inherit;
}
:root[data-theme="circus"] .mode:not(.live),
:root[data-theme="circus"] .round:not(.final) {
  background: color-mix(in srgb, var(--rose-gold-ink) 16%, transparent);
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .round-pips i {
  background: color-mix(in srgb, var(--rose-gold-ink) 28%, transparent);
}
:root[data-theme="circus"] .round-pips i.done {
  background: var(--rose-gold-edge);
}
:root[data-theme="circus"] .round-pips i.now {
  background: var(--surface);
  box-shadow: 0 0 0 1.5px var(--c-900);
}
:root[data-theme="circus"] .progress {
  background: color-mix(in srgb, var(--rose-gold-ink) 18%, transparent);
  box-shadow: inset 0 1px 1px rgba(var(--c-900-rgb), 0.35);
}
:root[data-theme="aulos"] .mode:not(.live),
:root[data-theme="aulos"] .round:not(.final) {
  background: rgb(255 255 255 / 0.1);
}
:root[data-theme="aulos"] .round-pips i {
  background: rgb(255 255 255 / 0.22);
}
:root[data-theme="aulos"] .round-pips i.done {
  background: var(--c-400);
}
:root[data-theme="aulos"] .round-pips i.now {
  background: #fff;
  box-shadow: 0 0 0 1.5px #19181D;
}
:root[data-theme="aulos"] .progress {
  background: rgb(255 255 255 / 0.14);
  box-shadow: inset 0 1px 1px rgb(0 0 0 / 0.3);
}
.bar h1 {
  flex: none;
  margin: 0;
  font: 800 var(--fs-section)/1 var(--font);
  letter-spacing: 0.04em;
  white-space: nowrap;
  color: var(--ink);
}
.map,
.mode,
.round {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  font: 800 var(--fs-label)/1 var(--font);
  white-space: nowrap;
}
.map {
  background: var(--surface);
  --paper: 1;
  color: var(--ink);
  box-shadow: 0 1px 2px rgba(var(--c-900-rgb), 0.12);
}
.mode {
  background: rgba(255, 255, 255, 0.52);
  color: var(--ink);
}
.mode.live {
  background: var(--c-800);
  --paper: 0;
  color: #fff;
  box-shadow: 0 1px 3px rgba(var(--c-900-rgb), 0.22);
}
.round {
  gap: 7px;
  background: rgba(255, 255, 255, 0.48);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.round.final {
  background: var(--surface);
  --paper: 1;
  color: var(--c-800);
  box-shadow: 0 1px 3px rgba(var(--c-900-rgb), 0.16);
}
.round-pips {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.round-pips i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: rgba(var(--c-900-rgb), 0.2);
  transition: transform var(--dur-fast) var(--ease-out), background var(--dur-fast);
}
.round-pips i.done {
  background: var(--c-700);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.round-pips i.now {
  width: 7px;
  height: 7px;
  background: var(--ink);
  --paper: 0;
  box-shadow: 0 0 0 1.5px var(--surface);
}
.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  animation: beat 1.2s var(--ease-out) infinite;
}
@keyframes beat {
  50% { opacity: 0.25; }
}
.grow {
  flex: 1 1 auto;
}
.progress-wrap {
  position: relative;
  flex: 0 1 236px;
  min-width: 64px;
  height: 24px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: none;
}
.progress {
  width: 100%;
  height: 6px;
  border-radius: 3px;
  background: rgba(var(--c-900-rgb), 0.18);
  box-shadow: inset 0 1px 1px rgba(var(--c-900-rgb), 0.15);
  overflow: hidden;
  transition: height var(--dur-fast);
}
.progress-wrap:hover .progress {
  height: 8px;
}
.progress > i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.mark {
  position: absolute;
  top: 50%;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  translate: -50% -50%;
  background: rgba(255, 255, 255, 0.85);
  --paper: 0;
  box-shadow: 0 0 0 1px rgba(var(--c-900-rgb), 0.28);
  transition: transform var(--dur-fast) var(--ease-out);
}
.mark.skill {
  width: 6px;
  height: 6px;
  background: var(--c-800);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 1.5px var(--surface);
}
.mark.lead {
  background: var(--gold-soft);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 1px var(--gold);
}
/* The alpaca hitting someone: a short bar, like its car. */
.mark.car {
  width: 9px;
  height: 5px;
  border-radius: 2px;
  background: var(--c-600);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 1.5px var(--surface);
}
.progress-wrap:hover .mark {
  transform: scale(1.2);
}
.icon-key {
  width: 30px;
  padding: 0;
}
.bar-toggle {
  gap: 5px;
  padding: 0 10px;
}
.speed-key {
  min-width: 40px;
  font: 800 var(--fs-number)/1 var(--font-latin);
}
.speed-key.on:not(:disabled) {
  --key-top: var(--surface);
  --paper: 1;
  --key-bottom: var(--surface);
}
.live-key {
  gap: 6px;
  color: var(--c-800);
}
.live-key .dot {
  background: var(--c-700);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}

/* ---- the stage: the board as large as it fits, what is between races on a card over it */
.stage {
  grid-area: stage;
  position: relative;
  min-width: 0;
  min-height: 0;
  padding: 10px 18px 0;
  display: flex;
}
.lap {
  flex: 1 1 auto;
  transition: opacity var(--dur-slow) var(--ease-out), filter var(--dur-slow) var(--ease-out);
}
.lap.behind {
  opacity: 0.42;
  filter: saturate(0.82);
}
.calm .lap {
  transition: none;
}
.note {
  position: absolute;
  left: 50%;
  top: 14px;
  z-index: 6;
  margin: 0;
  translate: -50% 0;
  box-shadow: var(--shadow-paper);
}
.card {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 6;
  translate: -50% -50%;
  max-width: calc(100% - 24px);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper), 0 20px 48px -14px rgba(var(--c-900-rgb), 0.42);
}
.card-enter-active {
  transition: opacity 320ms var(--ease-out), scale 320ms var(--ease-pop);
}
.card-leave-active {
  transition: opacity 200ms var(--ease-in);
}
.card-enter-from {
  opacity: 0;
  scale: 0.9;
}
.card-leave-to {
  opacity: 0;
}
.wait {
  gap: 8px;
  min-width: 176px;
  padding: 16px 30px 20px;
}
.wait small {
  padding: 4px 11px;
  border-radius: 999px;
  background: var(--c-100);
  --paper: 1;
  font: 800 var(--fs-label)/1.1 var(--font);
  color: var(--coral-ink);
}
.wait b {
  font: 800 46px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

/* ---- finished: the podium (1st step in gold and crowned), the last two beside it, and what my bets won */
.result {
  gap: 12px;
  padding: 32px 34px 18px;
}
.podium {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.place {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 92px;
  --tuanzi-size: 64px;
}
.figure {
  position: relative;
  line-height: 0;
}
.podium-crown {
  position: absolute;
  z-index: 2;
  left: 50%;
  top: -12px;
  translate: -50% 0;
  color: var(--gold);
  filter:
    drop-shadow(0 1.4px 0 #fff) drop-shadow(0 -1.4px 0 #fff)
    drop-shadow(1.4px 0 0 #fff) drop-shadow(-1.4px 0 0 #fff)
    drop-shadow(0 2px 3px rgba(var(--c-900-rgb), 0.3));
}
.podium-crown :deep(path) {
  fill: var(--gold-soft);
}
/* Second on the left, the winner in the middle, third on the right; the last two stand on the floor beside. */
.place.p1 { order: 2; --tuanzi-size: 96px; width: 114px; }
.place.p2 { order: 1; }
.place.p3 { order: 3; }
.place.p4,
.place.p5 {
  width: 56px;
  --tuanzi-size: 40px;
}
.place.p4 { order: 4; margin-left: 12px; }
.place.p5 { order: 5; }
.step {
  display: grid;
  place-items: center;
  width: 100%;
  height: 18px;
  border-radius: var(--radius-s) var(--radius-s) 0 0;
  background: color-mix(in oklab, var(--c-100) 65%, var(--surface));
  --paper: 1;
  font: 800 var(--fs-heading)/1 var(--font-latin);
  color: var(--ink-3);
}
/* 1st place: the legendary gold step. */
.p1 .step {
  height: 66px;
  font-size: 30px;
  background: var(--grad-gold);
  --paper: 0;
  color: var(--ink);
  box-shadow:
    inset 0 1.5px 0 rgba(255, 255, 255, 0.72),
    inset 0 0 0 1.5px var(--gold);
}
.p2 .step {
  height: 44px;
  background: var(--c-200);
  --paper: 1;
  color: var(--ink-2);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55);
}
.p3 .step {
  height: 30px;
  background: var(--c-100);
  --paper: 1;
  color: var(--ink-2);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.65);
}
.p4 .step,
.p5 .step {
  font-size: var(--fs-number);
}
.place.lit:not(.p1) .step {
  background: var(--c-500);
  --paper: 0;
  color: var(--ink);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45), 0 0 14px rgba(var(--c-500-rgb), 0.5);
}
.place.p1.lit .step {
  box-shadow:
    inset 0 1.5px 0 rgba(255, 255, 255, 0.8),
    0 0 0 2px var(--gold),
    0 0 20px rgba(var(--gold-rgb), 0.65);
}
.place.missed .step {
  opacity: 0.6;
}
.net {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--coral-ink);
}
.net-coin {
  --size: 36px;
}
.net b {
  font: 800 40px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  animation: win-pop 600ms var(--ease-pop) both;
}
@keyframes win-pop {
  0% { transform: scale(0.6); opacity: 0; }
}
.next {
  margin: 0;
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
}
.next b {
  font: 800 var(--fs-number)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.result-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}
.result-actions .ui-btn {
  gap: 5px;
}

/* ---- the field down the right: a sheet of paper, first on top */
.side {
  grid-area: side;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 12px 12px 12px 0;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.runner {
  position: relative;
  display: grid;
  grid-template-columns: 18px 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  min-height: 62px;
  padding: 6px 10px 6px 8px;
  box-sizing: border-box;
  border-radius: var(--radius-m);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
  transition: background 240ms var(--ease-out), box-shadow 240ms var(--ease-out);
}
.rank-move {
  transition: transform 520ms var(--ease-in-out);
}
/* Whose turn it is: the row latched in coral. */
.runner.turn {
  background: var(--c-200);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 2px var(--c-500), var(--shadow-paper);
}
.no {
  text-align: center;
  font: 800 var(--fs-heading)/1 var(--font-latin);
  color: var(--ink-3);
}
.runner.first .no {
  color: var(--gold);
  text-shadow: 0 1px 0 rgba(var(--c-900-rgb), 0.14);
}
.runner .face {
  --tuanzi-size: 44px;
}
.who {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.line {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.hue {
  flex: none;
  width: 4px;
  height: 13px;
  border-radius: 2px;
}
.name {
  font: 800 var(--fs-body)/1.1 var(--font);
  color: var(--ink);
  white-space: nowrap;
}
.trait {
  flex: none;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--c-500);
  --paper: 0;
  font: 800 var(--fs-caption)/1.1 var(--font);
  color: var(--ink);
  white-space: nowrap;
}
.does {
  overflow: hidden;
  font: 700 var(--fs-caption)/1.1 var(--font);
  color: var(--ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* How far along: a crisp bar paired with the runner's exact square count, gold for the 1st-place leader. */
.along-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.along {
  flex: 1 1 0;
  display: block;
  height: 4px;
  border-radius: 2px;
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  overflow: hidden;
}
.along > i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--c-400), var(--c-500));
  --paper: 0;
  color: var(--ground-ink, currentColor);
  transition: width 480ms var(--ease-out);
}
.runner.first .along > i {
  background: var(--grad-gold);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.sq-num {
  flex: none;
  min-width: 28px;
  text-align: right;
  font: 800 11px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink-3);
}
.runner.first .sq-num {
  color: var(--coral-ink);
}
.tail {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
}
/* Three faces to a row: a six-sided die takes two rows, not the words' room. */
.form {
  display: grid;
  grid-template-columns: repeat(3, auto);
  gap: 2px;
}
.form .race-die {
  --s: 12px;
  --die-shadow: 0 0 transparent;
}
.mine {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink);
}
.mine img {
  width: 15px;
  height: 15px;
}
/* My bets: notched paper stubs under the field, the winners coral once the race is run. */
.tickets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 2px 1px;
  list-style: none;
  overflow: hidden;
}
.ticket {
  display: inline-flex;
  filter: drop-shadow(0 1px 1px rgba(var(--c-900-rgb), 0.14)) drop-shadow(0 2px 4px rgba(var(--c-900-rgb), 0.12));
}
.ticket-paper {
  --x: 8px;
  --bite: 3.2px;
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 9px 0 13px;
  box-sizing: border-box;
  border-radius: var(--radius-s);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  -webkit-mask:
    radial-gradient(circle at var(--x) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at var(--x) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at var(--x) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at var(--x) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
}
.ticket .perf {
  position: absolute;
  top: 5px;
  bottom: 5px;
  left: var(--x);
  width: 3px;
  margin-left: -1.5px;
  background: radial-gradient(circle, var(--c-400) 1.1px, transparent 1.5px) 50% 0 / 3px 5px repeat-y;
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.ticket small {
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
}
.ticket b {
  font: 800 var(--fs-number)/1 var(--font-latin);
  color: var(--ink);
}
.ticket .coin {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  margin-left: 2px;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink-2);
}
.ticket .coin img {
  width: 14px;
  height: 14px;
}
.ticket.won .ticket-paper {
  background: var(--c-500);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.ticket.won .perf {
  background: radial-gradient(circle, #fff 1.1px, transparent 1.5px) 50% 0 / 3px 5px repeat-y;
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.ticket.won small,
.ticket.won .coin {
  color: var(--ink);
}
:root[data-theme="circus"] .runner.turn {
  box-shadow: 0 0 0 2px var(--c-700), var(--shadow-paper);
}
:root[data-theme="circus"] .trait {
  background: var(--velvet);
  color: var(--surface);
}
:root[data-theme="circus"] .along > i {
  background: linear-gradient(90deg, var(--velvet), var(--c-700));
}
:root[data-theme="circus"] .ticket-paper {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .ticket .perf {
  background: radial-gradient(circle, var(--rose-gold-edge) 1.1px, transparent 1.5px) 50% 0 / 3px 5px repeat-y;
}
:root[data-theme="circus"] .ticket.won .ticket-paper {
  background: var(--velvet-band);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .ticket.won .perf {
  background: radial-gradient(circle, var(--rose-gold-edge) 1.1px, transparent 1.5px) 50% 0 / 3px 5px repeat-y;
}
:root[data-theme="circus"] .ticket.won b {
  color: var(--surface);
}
:root[data-theme="circus"] .ticket.won small,
:root[data-theme="circus"] .ticket.won .coin {
  color: var(--rose-gold-ink);
}

/*
 * ---- under the board: the lineup dock, five seats in left-to-right turn order, each a die over its tuanzi.
 */
.deck {
  grid-area: deck;
  position: relative;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 18px 9px;
}
.lineup {
  --seat: 54px;
  --die-size: calc(var(--seat) * 0.62);
  --face: calc(var(--seat) * 0.66);
  display: flex;
  align-items: flex-end;
  gap: 20px;
  margin: 0;
  padding: 6px 20px 7px;
  list-style: none;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}
.seat {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(var(--seat) * 0.1);
  width: var(--seat);
}
/* Directional chevron between seats showing left-to-right play order. */
.seat + .seat::before {
  content: "";
  position: absolute;
  left: -13px;
  bottom: calc(var(--seat) * 0.36);
  width: 5px;
  height: 5px;
  border-top: 2px solid var(--c-300);
  border-right: 2px solid var(--c-300);
  rotate: 45deg;
  pointer-events: none;
}
/* The die rests on the seat's top; it rises when its tuanzi's turn comes, and fades once that move is done. */
.slot {
  display: grid;
  place-items: end center;
  width: var(--die-size);
  height: var(--die-size);
}
.seat-die {
  --s: var(--die-size);
  transition: opacity 280ms var(--ease-out), translate 280ms var(--ease-pop), scale 280ms var(--ease-pop);
}
.seat-die.out {
  opacity: 0.35;
}
.seat.turn .seat-die {
  translate: 0 calc(var(--seat) * -0.16);
  scale: 1.08;
  filter: drop-shadow(0 0 calc(var(--seat) * 0.08) rgba(var(--c-500-rgb), 0.9));
}
.seat .head {
  display: grid;
  place-items: center;
  width: var(--seat);
  height: calc(var(--seat) * 0.8);
  border-radius: 999px;
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  --tuanzi-size: var(--face);
  transition:
    translate 280ms var(--ease-pop),
    opacity 280ms var(--ease-out),
    background 280ms var(--ease-out),
    box-shadow 280ms var(--ease-out);
}
.seat.done .head {
  opacity: 0.56;
}
.seat.turn .head {
  opacity: 1;
  translate: 0 -4px;
  background: var(--c-500);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-backlight);
}
.seat.waiting .head {
  animation: seat-glow 1s var(--ease-in-out) infinite alternate;
}
@keyframes seat-glow {
  from { box-shadow: 0 0 0 0 rgba(var(--c-500-rgb), 0.6); }
  to { box-shadow: 0 0 0 7px rgba(var(--c-500-rgb), 0); }
}
.seat-move {
  transition: transform 640ms var(--ease-in-out);
}
/* The alpaca's seat: its car, wider than a tuanzi, in the same pill; it pops in when the alpaca first takes a turn. */
.seat .head.car img {
  display: block;
  width: 86%;
  height: auto;
  translate: 0 4%;
  filter: var(--sticker);
  pointer-events: none;
}
.seat-enter-active {
  transition: opacity 320ms var(--ease-out), scale 420ms var(--ease-pop);
}
.seat-enter-from {
  opacity: 0;
  scale: 0.5;
}
/*
 * Scrubbing a replay back past the alpaca's first round, its seat goes at once and the others close up. Left alone it
 * would wait out the seats' move (640 ms) where it stood.
 */
.seat-leave-active {
  display: none;
}
/* Post-race final board dock: sits in the deck strip below the board so no tile is ever obscured. */
.board-dock {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  padding: 6px 10px 6px 14px;
  border-radius: 999px;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}
.dock-label {
  font: 800 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
  white-space: nowrap;
}
.board-dock .ui-btn {
  gap: 5px;
}
/* The last round: a crisp coral badge stamped cleanly at the deck's upper right. */
.cue {
  position: absolute;
  z-index: 3;
  right: 22px;
  top: 2px;
  margin: 0;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--c-500);
  --paper: 0;
  box-shadow: 0 0 0 2px var(--surface), var(--shadow-backlight);
  font: 800 var(--fs-body)/1.2 var(--font);
  color: var(--ink);
  white-space: nowrap;
  animation: cue 2.6s var(--ease-out) both;
}
@keyframes cue {
  0% { opacity: 0; transform: scale(1.6); }
  14% { opacity: 1; transform: scale(0.94); }
  22% { transform: scale(1); }
  85% { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(1); }
}

.calm .dot,
.calm .net b,
.calm .cue,
.calm .seat.waiting .head {
  animation: none;
}
.calm .rank-move,
.calm .seat-move,
.calm .seat .head,
.calm .seat-die,
.calm .along > i,
.calm .round-pips i,
.calm .progress,
.calm .mark,
.calm .scrim-enter-active,
.calm .scrim-leave-active,
.calm .card-enter-active,
.calm .card-leave-active {
  transition: none;
}

/* A low window: the deck and the rows close up. */
@container watch (max-height: 640px) {
  .sheet {
    grid-template-rows: 46px minmax(0, 1fr) 88px;
  }
  .lineup {
    --seat: 44px;
    gap: 16px;
    padding: 4px 16px 5px;
  }
  .seat + .seat::before {
    left: -11px;
  }
  .board-dock {
    margin-bottom: 4px;
  }
  .result {
    gap: 9px;
    padding: 24px 28px 14px;
  }
  .runner {
    min-height: 54px;
  }
  .does {
    display: none;
  }
}
@container watch (max-width: 940px) {
  .sheet {
    grid-template-columns: minmax(0, 1fr) 236px;
  }
  .form,
  .round-pips {
    display: none;
  }
}
</style>
