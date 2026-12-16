<script setup lang="ts">
// The park's scratch cards (protocol/PROTOCOL.md 刮刮乐): 阿草 keeps the
// stall from the park's coral band (band.ts: its face, and the odds behind the band's info key); the save's own cards
// of the latest days are behind the 明细 key in the bottom bar (ScratchLedger). The cards on sale
// lie on the table: the one picked straight in front, another tilted behind it with its stub showing; pressing the
// one behind swaps them. With one card on sale it lies alone. A card is nine cells under a foil coating. Dragging
// over it scratches the coating off, and three cells alike are the prize. The server decides the prize when the card
// is bought and pays it when the card is revealed (scratchCards.ts), so the balance gives nothing away while the
// coating is on. Wins are celebrated by size: the coins back plainly, then three steps.
// A card of the old shard scratch cards (/api/scratch, stores/player.ts) still unrevealed comes onto the table first,
// alone and without a price, and is revealed the old way; then the table goes back to the cards on sale. A card
// bought before it was hidden (scratchCards.ts ON_SALE) also comes onto the table alone, and is scratched and paid
// like any other; after it the key clears the table instead of buying another.
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import * as sfx from "../../audio/sfx";
import { assetUrl } from "../../asset";
import { characterColor, emoteCover } from "../../manifest";
import { collection, error as playerError, loadScratch, online, revealScratch, scratchCard, status } from "../../stores/player";
import { park, parkTry } from "../../stores/park";
import { sendEmote } from "../../stores/room";
import { settings } from "../../stores/settings";
import { reducedMotion } from "../../stores/theme";
import { ACHAO } from "../../ui/achao";
import NamePlate from "../../pet/NamePlate.vue";
import { allPlates, nameBand, plateSize, plateUnlocked } from "../../pet/plates";
import PlateDetail from "../PlateDetail.vue";
import Icon from "../../ui/Icon.vue";
import asoulLogo from "../../assets/brand/asoul-logo.svg";
import { Coating, HOST, SCRATCH_EMOTES, ownedScratchEmotes, type Box } from "../../scratch";
import { parkTab, useBand } from "./band";
import { COIN_SMALL } from "./coin";
import ScratchLedger from "./ScratchLedger.vue";
import ScratchOdds from "./ScratchOdds.vue";
import ScratchShowcase from "./ScratchShowcase.vue";
import ScratchTile from "./ScratchTile.vue";
import {
  KINDS, cellOf, faceOf, levelOf, onSale, outcomeOf, parkScratch, topPrize,
  type CardKind, type Level, type ParkCard, type ParkPrize, type ParkReveal, type ParkScratchState,
} from "./scratchCards";

/** The rest of the coating lifts by itself once every cell is this much uncovered. */
const DONE_SHARE = 0.7;
/** Squares a side in the grid that measures the scratching: a cell is some 12 by 12 of them. */
const GRID = 40;
/** Brush radius as a share of the card's width. */
const BRUSH = 0.075;
/** Long enough for the card to land. */
const DEAL_MS = 460;
/** Past this share of hard pity the sticker gauge glows softly. */
const PITY_NEAR = 70;
const NAMES: Record<CardKind, string> = { basic: "普通", premium: "豪华" };
// The park opens only once the server's economy is known (ParkPage).
const SCRATCH = parkScratch();
const ON_SALE = onSale();
const EMOTE_SET = SCRATCH.cards.basic.emote?.set ?? "";
const fmt = (n: number) => n.toLocaleString("en-US");
/** Result tags by level: a miss and the coins back are plain, then coral, wine and gold. */
const TAGS: Record<string, string> = { 0: "light", plain: "light", 1: "coral", 2: "dark", 3: "gold frame-gold" };
/** Stickers in the album lean a little, each its own way. */
const leanOf = (n: number) => `${((n * 7) % 5) * 2 - 4}deg`;
const emoteSrc = (key: string) => assetUrl(emoteCover(key));

const calm = computed(() => reducedMotion.value);
const coins = computed(() => park.value?.coins ?? status.value?.park?.coins ?? 0);
const ownedKeys = computed(() => new Set(ownedScratchEmotes(collection.owned)));
const pity = ref(0);
/** The server's word on the set (an emote on an unrevealed old card counts), else the album's. */
const whole = ref<boolean | null>(null);
const complete = computed(() => whole.value ?? ownedKeys.value.size >= SCRATCH_EMOTES.length);
const pityMax = SCRATCH.cards.basic.emote?.pity ?? 10;
const pityPercent = computed(() => Math.min(100, (pity.value / pityMax) * 100));
const pityNear = computed(() => pityPercent.value >= PITY_NEAR && !calm.value);

/** The plate the whole set unlocks, under the album as a partner at x0.7 would see it. */
const albumPlate = allPlates().find((p) => p.kind === "sweep" && p.set === EMOTE_SET) ?? null;
const PLATE_SCALE = 0.7;
const plateBox = plateSize(PLATE_SCALE);
const plateFont = nameBand(PLATE_SCALE).font;
const plateOpen = computed(() => !!albumPlate && plateUnlocked(albumPlate.id, collection.owned));
const plateNick = computed(() => settings.nick.trim() || "匿名小面包");
const plateView = ref(false);

/** The card in front when the table is cleared. */
const FIRST: CardKind = ON_SALE[0] ?? "basic";
/** The card lying in front. */
const kind = ref<CardKind>(FIRST);
const table = computed(() => SCRATCH.cards[kind.value]);
/** The card on the table: under its coating, then open. */
const card = ref<ParkCard | null>(null);
/** The card on the table is an old shard card (its cells read the same, its amounts are shards like the basic card's). */
const old = ref(false);
/** A coin card still to reveal while an old card holds the table: it comes next. */
let waiting: ParkCard | null = null;
/** Old cards revealed here: the panel's copy of the desk's state may still hold one for a moment. */
const doneOld = new Set<number>();
const open = ref(false);
/** The open card's prize, once it has reached the save. */
const prize = ref<ParkPrize | null>(null);
const paying = ref(false);
const buying = ref(false);
/** The card is on its way down to the table. */
const dealing = ref(false);
/** The coating is drawn for this card; the cells stay hidden until it is. */
const coated = ref(0);
/** Nothing has touched the coating yet, so it keeps its sheen. */
const untouched = ref(true);
/** The emote the open card just added to the album. */
const fresh = ref("");
const odds = ref(false);
/** The save's card history sheet is open. */
const history = ref(false);
const error = ref("");

/** The card in front is off sale: one bought before it was hidden. */
const offSale = computed(() => !ON_SALE.includes(kind.value));
/** The card on the table lies alone and is not sold again: an old card or one off sale. */
const lone = computed(() => old.value || offSale.value);
/** The tickets on the table: the cards on sale, or the lone card. */
const deck = computed<readonly CardKind[]>(() => (lone.value ? [kind.value] : ON_SALE));
/** The column shows the shelf of the card in front, the first card's for one off sale. */
const shelf = computed<CardKind>(() => (offSale.value ? FIRST : kind.value));
/** A bought card has landed on the table and awaits revealing. */
const canPeel = computed(() => !!card.value && !open.value && !dealing.value);

const outcome = computed(() => (card.value ? outcomeOf(card.value.cells) : null));
const cells = computed(() => card.value?.cells.map(cellOf) ?? Array.from({ length: 9 }, () => null));
const result = computed(() => (open.value ? outcome.value : null));
const level = computed<Level>(() => (result.value && card.value ? levelOf(result.value, card.value.kind, prize.value) : 0));
const winList = computed(() => (result.value && result.value.kind !== "miss" ? result.value.at : []));
const winAt = computed(() => new Set(winList.value));
const winStep = (i: number) => Math.max(0, winList.value.indexOf(i));
const cardTop = computed(() => topPrize(card.value?.kind ?? kind.value));

/** What the card paid, as its tag says it: an amount once known, else the thing won. */
const resultText = computed(() => {
  const r = result.value;
  if (!r) return "";
  const p = prize.value;
  if (p && p.shards && !p.item) return `+${fmt(p.shards)}`;
  switch (r.kind) {
    case "shards": return `+${fmt(r.amount)}`;
    case "emote": return "新表情";
    case "again": return "再来一张";
    case "skin": return "新皮肤";
    case "big": return "大隐藏卡";
    default: return "没中";
  }
});
const resultAmount = computed(() => resultText.value.startsWith("+"));

// ---- a win's amount counts up on the tag, longer the bigger the win; a plain refund or no motion shows it at once
const ROLL_MS: Record<1 | 2 | 3, number> = { 1: 580, 2: 880, 3: 1260 };
const resultTarget = computed<number | null>(() => {
  const r = result.value;
  if (!r) return null;
  const p = prize.value;
  if (p && p.shards && !p.item) return p.shards;
  return r.kind === "shards" ? r.amount : null;
});
const rolled = ref(0);
const landed = ref(false);
let rollFrame = 0;
watch(resultTarget, (to) => {
  cancelAnimationFrame(rollFrame);
  landed.value = false;
  if (to == null) {
    rolled.value = 0;
    return;
  }
  const lv = level.value;
  if (calm.value || lv === 0 || lv === "plain") {
    rolled.value = to;
    return;
  }
  const ms = ROLL_MS[lv];
  const start = performance.now();
  rolled.value = 0;
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    rolled.value = Math.round(to * (1 - (1 - t) ** 3));
    if (t < 1) rollFrame = requestAnimationFrame(step);
    else landed.value = true;
  };
  rollFrame = requestAnimationFrame(step);
}, { immediate: true });
onBeforeUnmount(() => cancelAnimationFrame(rollFrame));

const cost = computed(() => table.value.coins);
const short = computed(() => coins.value < cost.value);
/** 阿草 touts while the stall is open, watches a card being scratched, and takes each result personally. */
const hostFace = computed(() => {
  if (result.value) return faceOf(result.value, level.value);
  if (card.value) return HOST.watching;
  return short.value ? HOST.closed : HOST.open;
});
useBand("scratch", () => ({ host: ACHAO[hostFace.value], info: { label: "概率", open: () => (odds.value = true) } }));

/** The open card's prize did not get through: the key collects it again before anything else. */
const unpaid = computed(() => !!card.value && open.value && !prize.value && !paying.value);
const settled = computed(() => !card.value || (open.value && !!prize.value));
const canBuy = computed(() => online.value && !lone.value && !short.value && !buying.value && !paying.value && settled.value);
/** The card behind can come to the front: nothing is being scratched, bought or paid. */
const canSwap = computed(() => !lone.value && settled.value && !buying.value && !paying.value);
/** Too few coins for the card in front: the main key's place sends the player to the coin page. */
const toCoins = computed(() => online.value && short.value && !unpaid.value && !lone.value && settled.value);
const keyLabel = computed(() => {
  if (unpaid.value) return "再试一次";
  if (lone.value) return "下一张";
  if (!online.value) return "未连接";
  return card.value ? "再来一张" : "买一张";
});

let timers: ReturnType<typeof setTimeout>[] = [];
const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));

// ---- the coating: foil on a canvas over the cells, erased along the pointer
/** The live coating of the card on the table. */
const canvas = ref<HTMLCanvasElement | null>(null);
/** The coating printed on each empty ticket: drawn the same way, never scratched. */
const idle: Partial<Record<CardKind, HTMLCanvasElement>> = {};
const deckEl = ref<HTMLElement>();
let coating = new Coating();
let last: { x: number; y: number } | null = null;

function setCanvas(el: unknown) {
  const next = (el as HTMLCanvasElement | null) ?? null;
  if (canvas.value !== next) canvas.value = next;
}
function setIdle(k: CardKind, el: unknown) {
  const next = (el as HTMLCanvasElement | null) ?? undefined;
  if (idle[k] === next) return;
  idle[k] = next;
  if (next) void nextTick(paintIdle);
}

/** The A-SOUL mark pressed into the middle of the coating; drawn once it has loaded. */
const mark = new Image();
mark.src = asoulLogo;
mark.onload = () => {
  paintIdle();
  // A card dealt before the mark arrived gets its coating again, as long as nobody has scratched it.
  if (card.value && !open.value && untouched.value && coated.value === card.value.id) {
    coated.value = 0;
    paint();
  }
};
const MARK_RATIO = 2287 / 721;

const FALLBACK: Record<string, string> = {
  "--keep-200": "#FFDDCA", "--keep-300": "#FFC6AA", "--c-400": "#FFAD8A",
  "--c-500": "#FC966E", "--c-600": "#F17D5C", "--c-700": "#C34637", "--c-800": "#A12F35",
};
const rgbOf = (hex: string) => {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
/** `a` mixed into `b` at share `t`: canvas takes no color-mix(). */
const mix = (a: string, b: string, t: number) => {
  const pa = rgbOf(a);
  const pb = rgbOf(b);
  return `rgb(${pa.map((v, i) => Math.round(v * t + pb[i]! * (1 - t))).join(", ")})`;
};

/** The mark in one flat colour, on a canvas of its own (the file is black). */
function markIn(color: string, w: number, h: number): HTMLCanvasElement | null {
  const tint = document.createElement("canvas");
  tint.width = w;
  tint.height = h;
  const t = tint.getContext("2d");
  if (!t) return null;
  t.drawImage(mark, 0, 0, w, h);
  t.globalCompositeOperation = "source-in";
  t.fillStyle = color;
  t.fillRect(0, 0, w, h);
  return tint;
}

/**
 * Sizes `el` to its box and fills it with the metallic foil coating of a [k] card: warm coral foil for the basic card,
 * burnished rose-wine foil within the coral ramp for the premium one (keeping --gold strictly for legendary wins),
 * dual specular bands of light, an inset die-stamped border, and the A-SOUL mark embossed in white.
 */
function drawCoat(el: HTMLCanvasElement, k: CardKind): boolean {
  const w = el.clientWidth;
  const h = el.clientHeight;
  const ctx = w && h ? el.getContext("2d") : null;
  if (!ctx) return false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  el.width = Math.round(w * dpr);
  el.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(el);
  const tok = (name: string) => css.getPropertyValue(name).trim() || FALLBACK[name]!;
  const wine = k === "premium";
  const fill = ctx.createLinearGradient(0, 0, w, h);
  let shade: string;
  if (wine) {
    // Burnished rose-wine metallic foil across the coral ramp (--c-300 .. --c-800).
    shade = tok("--c-800");
    fill.addColorStop(0, mix(tok("--keep-300"), "#FFFFFF", 0.72));
    fill.addColorStop(0.28, tok("--c-500"));
    fill.addColorStop(0.62, tok("--c-700"));
    fill.addColorStop(1, shade);
  } else {
    shade = tok("--c-600");
    fill.addColorStop(0, mix(tok("--keep-300"), "#FFFFFF", 0.8));
    fill.addColorStop(0.45, tok("--c-400"));
    fill.addColorStop(1, tok("--c-500"));
  }
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);

  // Dual diagonal specular bands so the untouched foil reads as brushed metal.
  const shine = ctx.createLinearGradient(0, 0, w, h);
  shine.addColorStop(0.22, "rgba(255, 255, 255, 0)");
  shine.addColorStop(0.36, `rgba(255, 255, 255, ${wine ? 0.44 : 0.38})`);
  shine.addColorStop(0.44, "rgba(255, 255, 255, 0.08)");
  shine.addColorStop(0.52, "rgba(255, 255, 255, 0)");
  shine.addColorStop(0.64, "rgba(255, 255, 255, 0)");
  shine.addColorStop(0.71, `rgba(255, 255, 255, ${wine ? 0.22 : 0.18})`);
  shine.addColorStop(0.78, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = shine;
  ctx.fillRect(0, 0, w, h);

  // Die-stamped foil frame hairline inside the coating edge.
  ctx.strokeStyle = `rgba(255, 255, 255, ${wine ? 0.38 : 0.44})`;
  ctx.lineWidth = 1;
  ctx.strokeRect(5.5, 5.5, Math.max(0, w - 11), Math.max(0, h - 11));
  if (wine) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
    ctx.strokeRect(8.5, 8.5, Math.max(0, w - 17), Math.max(0, h - 17));
  }

  if (mark.complete && mark.naturalWidth) {
    const mw = Math.round(w * 0.5);
    const mh = Math.round(mw / MARK_RATIO);
    const pw = Math.round(mw * dpr);
    const ph = Math.round(mh * dpr);
    const x = (w - mw) / 2;
    const y = (h - mh) / 2;
    // Pressed in: the foil's shade along the lower edge, the white face over it.
    const under = markIn(shade, pw, ph);
    const face = markIn("#fff", pw, ph);
    if (under && face) {
      ctx.globalAlpha = 0.72;
      ctx.drawImage(under, x + 1, y + 1.5, mw, mh);
      ctx.globalAlpha = 0.96;
      ctx.drawImage(face, x, y, mw, mh);
      ctx.globalAlpha = 1;
    }
  }
  return true;
}

function paintIdle() {
  for (const k of KINDS) {
    const el = idle[k];
    if (el && el.isConnected) drawCoat(el, k);
  }
}

/**
 * The cells under the coating, in 0..1 of the coating's box. From layout offsets, so a ticket tilted or still
 * dealing in does not skew them; none when the layout is not as expected, and then the whole card counts.
 */
function cellBoxes(el: HTMLCanvasElement): Box[] {
  const root = el.offsetParent;
  const w = el.clientWidth;
  const h = el.clientHeight;
  if (!root || !w || !h) return [];
  const boxes: Box[] = [];
  for (const li of el.parentElement?.querySelectorAll<HTMLElement>(".cells > li") ?? []) {
    let x = -el.offsetLeft;
    let y = -el.offsetTop;
    let n: Element | null = li;
    for (; n instanceof HTMLElement && n !== root; n = n.offsetParent) {
      x += n.offsetLeft;
      y += n.offsetTop;
    }
    if (n !== root) return [];
    boxes.push({ x0: x / w, y0: y / h, x1: (x + li.offsetWidth) / w, y1: (y + li.offsetHeight) / h });
  }
  return boxes;
}

/** Draws a fresh coating for the card on the table. Does nothing while the page has no size (it is turned away). */
function paint() {
  const el = canvas.value;
  const current = card.value;
  if (!el || !current || open.value || coated.value === current.id) return;
  if (!drawCoat(el, current.kind)) return;
  coating = new Coating(GRID, cellBoxes(el));
  last = null;
  untouched.value = true;
  coated.value = current.id;
}
watch(canvas, () => void nextTick(paint), { flush: "post" });

// The ticket follows the panel's height: coatings are drawn again at the new size (a scratched one is left as it is).
const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
  paintIdle();
  if (card.value && !open.value && untouched.value) {
    coated.value = 0;
    paint();
  }
});
watch(deckEl, (el, was) => {
  if (was) resized?.unobserve(was);
  if (el) resized?.observe(el);
});
onBeforeUnmount(() => resized?.disconnect());

function scratchTo(e: PointerEvent) {
  const el = canvas.value;
  const ctx = el?.getContext("2d");
  if (!el || !ctx || open.value) return;
  const w = el.clientWidth;
  const h = el.clientHeight;
  const to = { x: e.offsetX / w, y: e.offsetY / h };
  const from = last ?? to;
  last = to;
  ctx.globalCompositeOperation = "destination-out";
  // Opaque, whatever drawCoat() left set: a see-through style would take the foil off only in part.
  ctx.strokeStyle = ctx.fillStyle = "#000";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = BRUSH * 2 * w;
  ctx.beginPath();
  ctx.moveTo(from.x * w, from.y * h);
  ctx.lineTo(to.x * w, to.y * h);
  ctx.stroke();
  // A press that never moves still takes a dab off.
  ctx.beginPath();
  ctx.arc(to.x * w, to.y * h, BRUSH * w, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  untouched.value = false;
  coating.stroke(from.x, from.y, to.x, to.y, BRUSH);
  if (coating.least >= DONE_SHARE) finish();
}
function down(e: PointerEvent) {
  if (e.button !== 0 || open.value) return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  last = null;
  scratchTo(e);
}
function move(e: PointerEvent) {
  if (last && e.buttons & 1) scratchTo(e);
}
function up() {
  last = null;
}

// ---- the round: buy, scratch, collect; swap the cards between rounds
function take(state: ParkScratchState) {
  pity.value = state.pity;
  whole.value = state.emotesWhole;
}

/** A card comes onto the table: the one just bought, or one left unrevealed by an earlier visit. */
function put(next: ParkCard, fromOld = false) {
  old.value = fromOld;
  kind.value = next.kind;
  card.value = next;
  open.value = false;
  prize.value = null;
  fresh.value = "";
  sfx.flip(true);
  if (!calm.value) {
    dealing.value = true;
    later(DEAL_MS, () => (dealing.value = false));
  }
  void nextTick(paint);
}

/** Clears a settled card off the table; a card waiting to be revealed, or an old one, comes next. */
function clear() {
  if (!settled.value) return;
  card.value = null;
  old.value = false;
  open.value = false;
  prize.value = null;
  fresh.value = "";
  error.value = "";
  if (offSale.value) kind.value = FIRST;
  const next = waiting;
  waiting = null;
  if (next) put(next);
  else offerOld();
  void nextTick(paintIdle);
}

/** The card behind comes to the front. */
function swap(next: CardKind) {
  if (!canSwap.value || next === kind.value) return;
  kind.value = next;
  sfx.flip(true);
  clear();
}

/** An old card still to reveal takes the table when nothing else is on it. */
function offerOld() {
  const pending = scratchCard.value;
  if (pending && !doneOld.has(pending.id) && !card.value) put({ id: pending.id, kind: "basic", cells: pending.cells }, true);
}
watch(scratchCard, offerOld);

let loading = false;
async function load() {
  if (loading) return;
  loading = true;
  const r = await parkTry<ParkScratchState>("GET", "/api/park/scratch");
  loading = false;
  if (!r.ok) return;
  take(r.data);
  const pending = r.data.card;
  if (!pending || (pending.id === card.value?.id && !old.value)) return;
  // An old card keeps the table until its result has been seen.
  if (card.value && (old.value || !settled.value)) waiting = pending;
  else put(pending);
}

async function buy() {
  if (!canBuy.value) return;
  error.value = "";
  buying.value = true;
  const r = await parkTry<ParkScratchState>("POST", "/api/park/scratch", { kind: kind.value });
  buying.value = false;
  if (!r.ok) {
    error.value = r.error.message;
    return;
  }
  take(r.data);
  if (r.data.card) put(r.data.card);
}

/** The coating is off: the card shows what it pays and the prize is collected. */
function finish() {
  if (!card.value || open.value) return;
  open.value = true;
  last = null;
  sfx.flip();
  const lv = outcome.value ? levelOf(outcome.value, card.value.kind) : 0;
  if (lv === 2 || lv === 3) sfx.pageTurn();
  void collect();
}

async function collect() {
  const current = card.value;
  if (!current || paying.value || prize.value) return;
  error.value = "";
  if (old.value) return collectOld(current);
  paying.value = true;
  const r = await parkTry<ParkReveal>("POST", "/api/park/scratch/reveal", { card: current.id });
  paying.value = false;
  if (!r.ok) {
    error.value = r.error.message;
    return;
  }
  take(r.data);
  if (card.value?.id !== current.id) return;
  prize.value = r.data.prize;
  const item = r.data.prize.item;
  if (item?.startsWith("emote:")) {
    fresh.value = item.slice(6);
    // The pet shows the new sticker off, to the room as well.
    sendEmote(fresh.value);
  }
}

async function collectOld(current: ParkCard) {
  paying.value = true;
  let p: Awaited<ReturnType<typeof revealScratch>> = null;
  try {
    p = await revealScratch(current.id);
  } catch (e) {
    // The desk window did not answer in time.
    playerError.value = e instanceof Error ? e.message : String(e);
  } finally {
    paying.value = false;
  }
  if (!p) {
    error.value = playerError.value || "无法连接服务器";
    return;
  }
  doneOld.add(current.id);
  if (card.value?.id !== current.id || !old.value) return;
  prize.value = { tier: p.item ? "emote" : p.shards ? "shards" : "miss", shards: p.shards, coins: 0, item: p.item };
  if (p.item?.startsWith("emote:")) {
    fresh.value = p.item.slice(6);
    sendEmote(fresh.value);
  }
  void load();
}

function press() {
  if (unpaid.value) void collect();
  else if (lone.value) clear();
  else void buy();
}

/**
 * Space peels an already-bought card resting on the table (card && !open && !dealing), and NEVER buys a card.
 * Combined with Space-blocking on .buy and distinct keys on the action buttons, spamming Space cannot spend coins.
 */
function onKey(e: KeyboardEvent) {
  if (!active || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (odds.value || history.value || plateView.value || document.querySelector("[data-overlay]")) return;
  const el = document.activeElement as HTMLElement | null;
  if (el?.closest?.("input, textarea, select, [contenteditable]")) return;
  if (e.code !== "Space" && e.key !== " ") return;
  if (canPeel.value) {
    e.preventDefault();
    e.stopPropagation();
    finish();
  }
}

let active = false;
// The page is kept alive: mounting (the park may open while the page is shown) and coming back both load the table.
onMounted(() => {
  sfx.prime();
  enter();
});
onActivated(enter);
function enter() {
  if (active) return;
  active = true;
  window.addEventListener("keydown", onKey);
  void load();
  void loadScratch();
  void nextTick(() => {
    paint();
    paintIdle();
  });
}
function leave() {
  if (!active) return;
  active = false;
  window.removeEventListener("keydown", onKey);
  timers.forEach(clearTimeout);
  timers = [];
  dealing.value = false;
  last = null;
}
onDeactivated(leave);
onBeforeUnmount(leave);

// Another save: its table starts empty, and its card still to reveal is asked for.
watch(() => status.value?.player, (player, was) => {
  if (!was || player === was) return;
  card.value = null;
  kind.value = FIRST;
  old.value = false;
  waiting = null;
  prize.value = null;
  whole.value = null;
  void nextTick(paintIdle);
  if (active && player) {
    void load();
    void loadScratch();
  }
});
</script>

<template>
  <section class="stall" :class="[kind, { calm }]" aria-label="刮刮乐">
    <div class="floor">
      <div class="table" data-rise>
        <div ref="deckEl" class="deck" :class="{ solo: deck.length === 1 }">
          <!-- 16 times and up: a ring of light goes out from the card once; 100 times and the top prizes: gold rays. -->
          <i v-if="level === 2 || level === 3" :key="`burst-${card?.id}`" class="burst" :class="`burst-${level}`" aria-hidden="true"></i>

          <div
            v-for="k in deck" :key="k" class="ticket"
            :class="[k, k === kind
              ? ['front', level !== 0 ? `lv-${level}` : '', { on: !!card, deal: dealing, open }]
              : ['behind', { locked: !canSwap }]]"
          >
            <div class="paper">
              <!-- The stub: the A-SOUL mark, the card's name and price, and the number of the card on the table. -->
              <p class="stub" aria-hidden="true">
                <i class="stub-mark"></i>
                <template v-if="!(old && k === kind)">
                  <b class="name">{{ NAMES[k] }}</b>
                  <span class="price"><img :src="COIN_SMALL" alt="" draggable="false" />×{{ SCRATCH.cards[k].coins }}</span>
                </template>
                <span v-if="k === kind && card" class="serial">No.{{ String(card.id).padStart(6, "0") }}</span>
              </p>
              <div class="field">
                <template v-if="k === kind">
                  <ol class="cells" :class="{ veiled: !card || (!open && coated !== card.id) }">
                    <li
                      v-for="(c, i) in cells" :key="i"
                      :class="[
                        { win: winAt.has(i), lose: !!result && !winAt.has(i) },
                        winAt.has(i) && level === 3 ? 'frame-gold' : '',
                      ]"
                      :style="winAt.has(i) ? { '--wi': winStep(i) } : undefined"
                    >
                      <ScratchTile
                        v-if="c" :cell="c" :hit="winAt.has(i)" :muted="!!result && !winAt.has(i)"
                        :top="c.kind === 'shards' && c.amount === cardTop" :level="level"
                      />
                    </li>
                  </ol>
                  <canvas
                    v-show="card" :ref="setCanvas" class="coat" :class="{ gone: open }" aria-hidden="true"
                    @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @lostpointercapture="up"
                  ></canvas>
                </template>
                <canvas v-if="k !== kind || !card" :ref="(el) => setIdle(k, el)" class="coat idle" aria-hidden="true"></canvas>
                <i v-if="k === kind && card && !open && untouched && !calm" class="sheen" aria-hidden="true"></i>
              </div>
            </div>

            <!-- Tactile quick-peel micro-keycap right under the scratching hand once scratching begins. -->
            <button
              v-if="k === kind && canPeel && !untouched" type="button" class="ui-btn small quick-peel"
              @click="finish"
            >
              <Icon name="spark" :size="13" /><span>全部刮开</span>
            </button>

            <b
              v-if="k === kind && result" :key="card?.id" class="ui-tag result"
              :class="[TAGS[String(level)], { word: !resultAmount, still: level === 0 || level === 'plain', landed }]" role="status"
            >
              <Icon v-if="resultAmount" name="shard" :size="26" />{{ resultAmount ? `+${fmt(rolled)}` : resultText }}
            </b>
            <button
              v-if="k !== kind" type="button" class="swap" :aria-label="NAMES[k]" :title="canSwap ? NAMES[k] : undefined"
              :disabled="!canSwap" @click="swap(k)"
            ></button>
          </div>
        </div>
      </div>

      <!--
        The column beside the table, one frame for the cards on sale: a heading, then the basic card's emote album or
        the premium card's prize showcase. Both stay in place, one over the other, so the heading does not move when
        the cards swap. The showcase is left out while the premium card is off sale.
      -->
      <div class="column" data-rise>
        <aside class="shelf album" :class="{ away: shelf !== 'basic' }" :inert="shelf !== 'basic'">
          <h4 class="ui-label"><span>阿草表情</span><small>{{ ownedKeys.size }} / {{ SCRATCH_EMOTES.length }}</small></h4>
          <ol class="stickers ui-scroll">
            <li
              v-for="(e, i) in SCRATCH_EMOTES" :key="e.key"
              :class="{ has: ownedKeys.has(e.key), fresh: fresh === e.key }" :title="ownedKeys.has(e.key) ? e.name : undefined"
              :style="{ '--lean': leanOf(i) }"
            >
              <img :src="emoteSrc(e.key)" :alt="ownedKeys.has(e.key) ? e.name : ''" loading="lazy" decoding="async" draggable="false" />
            </li>
          </ol>
          <div class="album-foot">
            <p v-if="complete" class="done"><Icon name="check" :size="14" /><b>已集齐</b></p>
            <div v-else class="pity" :class="{ near: pityNear }">
              <span>保底<b>{{ pity }}</b><i>/ {{ pityMax }}</i></span>
              <div class="ui-bar"><i :style="{ width: `${pityPercent}%` }"></i></div>
            </div>
            <button
              v-if="albumPlate" type="button" class="album-plate" :class="{ locked: !plateOpen }"
              :title="`预览铭牌：${albumPlate.name}`" @click="plateView = true"
            >
              <span class="plate-stage">
                <NamePlate
                  :card="albumPlate.id" :nick="plateNick" :color="characterColor(settings.character)"
                  :width="plateBox.width" :height="plateBox.height" :font="plateFont"
                  :still="!plateOpen || shelf !== 'basic' || calm"
                />
                <span v-if="!plateOpen" class="plate-lock" aria-hidden="true"><Icon name="lock" :size="11" /></span>
              </span>
              <i class="plate-ledge" aria-hidden="true"></i>
            </button>
          </div>
        </aside>

        <!-- The premium card's prizes worth showing: the top amount, a skin and a big hidden card (ScratchShowcase.vue). -->
        <aside
          v-if="ON_SALE.includes('premium')" class="shelf prizes" :class="{ away: shelf !== 'premium' }" :inert="shelf !== 'premium'"
        >
          <h4 class="ui-label"><span>大奖</span></h4>
          <ScratchShowcase :shown="shelf === 'premium'" />
        </aside>
      </div>
    </div>

    <PlateDetail v-if="plateView && albumPlate" :plate="albumPlate" @close="plateView = false" />
    <ScratchOdds v-if="odds" :kind="kind" :complete="complete" @close="odds = false" />
    <ScratchLedger v-if="history" @close="history = false" />

    <div class="park-actions">
      <button type="button" class="ui-btn park-ledger-key" @click="history = true"><Icon name="clock" :size="16" /><span>明细</span></button>
      <!-- A refusal stands in the bar beside the key, so the table does not move. -->
      <p v-if="error" class="ui-error stall-error" role="alert">{{ error }}</p>
      <span v-else-if="!lone" class="top"><small>最高</small><Icon name="shard" :size="18" /><b>{{ fmt(topPrize(kind)) }}</b></span>
      <div class="park-actions-main">
        <button v-if="card && !open" key="peel" type="button" class="ui-btn large peel" :disabled="dealing" @click="finish">
          <span>全部刮开</span>
        </button>
        <template v-else-if="toCoins">
          <span class="price"><img :src="COIN_SMALL" alt="" draggable="false" />×{{ cost }}</span>
          <button key="go" type="button" class="ui-btn large go" @click="parkTab = 'coin'">去换驼币</button>
        </template>
        <button
          v-else key="buy" type="button" class="ui-btn primary large buy" :class="{ pulse: canBuy && !card && !calm }"
          :disabled="!canBuy && !unpaid && !(lone && settled)" :aria-busy="buying || paying"
          @keydown.space.prevent @keyup.space.prevent @click="press"
        >
          <span>{{ keyLabel }}</span>
          <small v-if="!unpaid && !lone && online" class="buy-cost"><img :src="COIN_SMALL" alt="" draggable="false" />×{{ cost }}</small>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* The stall, on the park's sheet under the coral band: the table and the column beside it, then the bottom bar. */
.stall {
  display: flex;
  flex-direction: column;
}
.stall-error {
  min-width: 0;
  margin: 0;
}
.floor {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(216px, 32%);
  align-items: center;
  gap: 20px;
  --floor-l: 18px;
  --floor-t: 4px;
  padding: var(--floor-t) 24px 4px var(--floor-l);
}

/* ---- the table: two tickets, one in front and one tilted behind it */
.table {
  align-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  /* Out to the sheet's left and top edges, so the rays of a big win end where the paper does. */
  margin: calc(var(--floor-t) * -1) 0 0 calc(var(--floor-l) * -1);
  padding: var(--floor-t) 0 22px var(--floor-l);
  /* The rays stay inside the table: the body would scroll. The bottom padding is room for the result tag. */
  overflow: clip;
}
/*
 * Sized by the panel's height. The ticket's width follows from its height: the field under the stub is square.
 * The deck leaves room above and to the right for the ticket behind.
 */
.deck {
  --h: clamp(260px, calc(100cqh - 322px), 400px);
  --stub-h: 46px;
  --pad: 15px;
  --w: calc(var(--h) - var(--stub-h) + var(--pad));
  /* Far enough up that the name and price on the stub behind clear the front ticket. */
  --dx: calc(var(--w) * 0.1);
  --dy: 34px;
  position: relative;
  flex: none;
  width: calc(var(--w) * 1.1 + 26px);
  height: calc(var(--h) + 56px);
}
/* One ticket alone (one card on sale, or a lone card): no room kept for a ticket behind. */
.deck.solo {
  width: var(--w);
  height: var(--h);
}
/* A ticket is a physical keepsake, not a keycap: no lip. Drop shadow sits on the outer box outside the paper's mask. */
.ticket {
  position: absolute;
  left: 0;
  bottom: 0;
  width: var(--w);
  height: var(--h);
  filter: drop-shadow(0 1px 2px rgba(var(--c-900-rgb), 0.16)) drop-shadow(0 8px 14px rgba(var(--c-900-rgb), 0.14));
  transition: transform 360ms var(--ease-out), filter var(--dur-base) var(--ease-out);
}
.ticket.front {
  z-index: 2;
}
/* The card being scratched lifts off the page with crisper elevation. */
.ticket.front.on {
  filter: drop-shadow(0 2px 3px rgba(var(--c-900-rgb), 0.18)) drop-shadow(0 16px 22px rgba(var(--c-900-rgb), 0.22));
}
.ticket.behind {
  z-index: 1;
  filter: brightness(0.95) drop-shadow(0 1px 2px rgba(var(--c-900-rgb), 0.14)) drop-shadow(0 5px 10px rgba(var(--c-900-rgb), 0.12));
  transform: translate(var(--dx), calc(var(--dy) * -1)) rotate(6deg);
}
.ticket.behind:not(.locked):hover,
.ticket.behind:not(.locked):focus-within {
  filter: brightness(1.02) drop-shadow(0 3px 5px rgba(var(--c-900-rgb), 0.18)) drop-shadow(0 12px 20px rgba(var(--c-900-rgb), 0.2));
  transform: translate(calc(var(--dx) + 3px), calc(var(--dy) * -1 - 8px)) rotate(3.5deg);
}
.ticket.behind:not(.locked):active {
  transform: translate(calc(var(--dx) + 1px), calc(var(--dy) * -1 - 3px)) rotate(4.5deg);
  transition-duration: var(--dur-press);
}
.swap {
  position: absolute;
  z-index: 3;
  inset: 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-l);
  background: none;
  cursor: pointer;
}
.swap:disabled {
  cursor: default;
}
.swap:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 3px;
}

/* Cardstock: warm sunlit coral for basic, deep wine (--c-700/--c-800) with crisp specular bevel for premium.
 * Half-round punch notches sit on the stub's perforation line; -webkit-mask precedes mask for WKWebView. */
.paper {
  --notch: calc(var(--stub-h) - 5px);
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-l);
  background: linear-gradient(
    180deg,
    color-mix(in oklab, var(--c-400) 76%, #fff) 0%,
    var(--c-400) var(--notch),
    var(--c-500) var(--notch),
    color-mix(in oklab, var(--c-500) 86%, var(--c-600)) 100%
  );
  --paper: 0;
  color: var(--ground-ink, currentColor);
  -webkit-mask:
    radial-gradient(circle at 0 var(--notch), transparent 10.5px, #000 11px),
    radial-gradient(circle at 100% var(--notch), transparent 10.5px, #000 11px);
  mask:
    radial-gradient(circle at 0 var(--notch), transparent 10.5px, #000 11px),
    radial-gradient(circle at 100% var(--notch), transparent 10.5px, #000 11px);
  -webkit-mask-composite: source-in;
  mask-composite: intersect;
}
.premium .paper {
  background: linear-gradient(
    180deg,
    color-mix(in oklab, var(--c-700) 86%, var(--c-600)) 0%,
    var(--c-700) var(--notch),
    var(--c-800) var(--notch),
    color-mix(in oklab, var(--c-800) 78%, var(--c-900)) 100%
  );
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
/* Printed inner border and top catchlight; premium uses restrained white/rose bevel without abusing --gold. */
.paper::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow:
    inset 0 1.5px 0 rgba(255, 255, 255, 0.72),
    inset 0 0 0 6px transparent,
    inset 0 0 0 1px rgba(255, 255, 255, 0.36);
  pointer-events: none;
}
.paper::after {
  content: "";
  position: absolute;
  inset: 5.5px;
  border-radius: calc(var(--radius-l) - 5px);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.56);
  pointer-events: none;
}
.premium .paper::before {
  box-shadow: inset 0 1.5px 0 rgba(255, 255, 255, 0.42);
}
.premium .paper::after {
  box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.34), inset 0 0 0 4px rgba(255, 255, 255, 0.08);
}

/* Printed on the stub: the A-SOUL mark, the name, the price capsule and the card's serial; perforations under it. */
.stub {
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
  height: var(--stub-h);
  margin: 0;
  padding: 1px 20px 2px;
  box-sizing: border-box;
  color: var(--ink);
  white-space: nowrap;
  container: stub / inline-size;
}
.premium .stub {
  color: var(--on-ink);
  text-shadow: 0 1px 2px rgba(var(--c-900-rgb), 0.36);
}
.stub::after {
  content: "";
  position: absolute;
  left: 18px;
  right: 18px;
  bottom: 3.5px;
  height: 3px;
  background: radial-gradient(circle, rgba(255, 255, 255, 0.88) 1.25px, transparent 1.75px) 0 50% / 7.5px 3px repeat-x;
}
.premium .stub::after {
  background: radial-gradient(circle, rgba(255, 255, 255, 0.58) 1.25px, transparent 1.75px) 0 50% / 7.5px 3px repeat-x;
}
:root[data-theme="circus"] .paper {
  background: linear-gradient(
    180deg,
    var(--c-700) 0%,
    var(--c-700) var(--notch),
    var(--velvet) var(--notch),
    var(--c-900) 100%
  );
  color: var(--on-ink);
}
:root[data-theme="circus"] .premium .paper {
  background: linear-gradient(
    180deg,
    var(--velvet) 0%,
    var(--c-800) var(--notch),
    var(--c-900) var(--notch),
    var(--c-900) 100%
  );
}
:root[data-theme="circus"] .paper::before {
  box-shadow:
    inset 0 1.5px 0 color-mix(in srgb, var(--rose-gold-ink) 50%, transparent),
    inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .paper::after {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rose-gold-edge) 72%, transparent);
}
:root[data-theme="circus"] .stub {
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .stub .price {
  background: color-mix(in srgb, var(--rose-gold-ink) 18%, transparent);
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .stub-mark {
  background: var(--rose-gold);
}
:root[data-theme="circus"] .stub::after {
  background: radial-gradient(circle, var(--rose-gold-edge) 1.25px, transparent 1.75px) 0 50% / 7.5px 3px repeat-x;
}
.stub-mark {
  flex: none;
  width: 56px;
  aspect-ratio: 3.172;
  background: #fff;
  --paper: 0;
  color: var(--ground-ink, currentColor);
  -webkit-mask: url("../../assets/brand/asoul-logo.svg") center / contain no-repeat;
  mask: url("../../assets/brand/asoul-logo.svg") center / contain no-repeat;
}
.name {
  font: 800 var(--fs-section)/1 var(--font);
  letter-spacing: 0.06em;
}
.price,
.buy-cost {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font: 800 var(--fs-number)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.stub .price {
  padding: 3px 8px 3px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.48);
  font-size: 15px;
}
.premium .stub .price {
  background: rgba(255, 255, 255, 0.16);
  color: var(--on-ink);
}
.price img,
.buy-cost img {
  width: 17px;
  height: 17px;
  filter: drop-shadow(0 1px 1px rgba(var(--c-900-rgb), 0.25));
}
.serial {
  margin-left: auto;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.28);
  font: 800 11px/1.2 var(--font-latin);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.1em;
  opacity: 0.86;
}
.premium .serial {
  background: rgba(255, 255, 255, 0.14);
}
/* A small ticket keeps its name and price; the number goes. */
@container stub (max-width: 300px) {
  .serial {
    display: none;
  }
}

/* The nine cells, and over them the coating, in a crisp white window. */
.field {
  position: relative;
  flex: 1;
  container-type: inline-size;
  margin: 3px var(--pad) var(--pad);
  border-radius: var(--radius-m);
  background: color-mix(in oklab, var(--c-200) 55%, var(--surface));
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.94), inset 0 1px 3px rgba(var(--c-900-rgb), 0.14);
}
.premium .field {
  background: color-mix(in oklab, var(--c-700) 24%, var(--keep-100));
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.88), inset 0 1px 4px rgba(var(--c-900-rgb), 0.28);
}
.ticket.deal {
  animation: deal-in 440ms var(--ease-out) both;
}
@keyframes deal-in {
  from { opacity: 0; transform: translateY(-18px) rotate(-3deg) scale(0.94); }
}

.cells {
  position: absolute;
  inset: 3px;
  display: grid;
  grid-template: repeat(3, minmax(0, 1fr)) / repeat(3, minmax(0, 1fr));
  gap: 2.6cqw;
  margin: 0;
  padding: 0;
  list-style: none;
}
/* Nothing shows through before the coating is drawn. */
.cells.veiled {
  visibility: hidden;
}
.cells li {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  border-radius: calc(var(--radius-m) - 2px);
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.ticket.on .cells li {
  background: var(--surface);
  --paper: 1;
  box-shadow: inset 0 1px 0 #fff, 0 1px 2px rgba(var(--c-900-rgb), 0.08);
}

/* Three-of-a-kind progression: plain refund -> coral (lv-1) -> deep wine (lv-2) -> legendary gold (lv-3). */
.cells .win {
  --burst: rgba(var(--c-500-rgb), 0.62);
  --pop-delay: calc(var(--wi, 0) * 65ms);
  z-index: 1;
  background: linear-gradient(180deg, var(--surface), var(--c-50));
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 2.5px var(--c-600), 0 0 14px 1px var(--burst);
  animation:
    cell-pop 520ms var(--ease-spring) var(--pop-delay) both,
    win-pulse 2.4s var(--ease-in-out) calc(var(--pop-delay) + 520ms) infinite;
}
/* Coins back / sub-2x refund: calm crisp outline, no pop or pulse. */
.lv-plain .cells .win {
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: inset 0 0 0 2px var(--c-300), 0 1px 3px rgba(var(--c-900-rgb), 0.1);
  animation: none;
}
.lv-2 .cells .win {
  --burst: color-mix(in srgb, var(--c-700) 58%, transparent);
  background: linear-gradient(180deg, var(--surface), var(--c-100));
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 3px var(--c-800), 0 0 18px 2px var(--burst);
}
.lv-3 .cells .win {
  --burst: rgba(var(--gold-rgb), 0.78);
  border: 2.5px solid transparent;
  background:
    linear-gradient(180deg, #FFFDF6, var(--gold-soft)) padding-box,
    var(--frame-fill) var(--frame-at) / var(--frame-size) border-box;
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.9), 0 0 22px 3px var(--burst);
}
.cells .lose {
  background: color-mix(in oklab, var(--c-50) 68%, var(--surface));
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: none;
  transition: background var(--dur-slow) var(--ease-out);
}
@keyframes cell-pop {
  0% { transform: scale(0.86); }
  55% { transform: scale(1.09); }
  100% { transform: scale(1); }
}
@keyframes win-pulse {
  50% { filter: brightness(1.04); transform: scale(1.025); }
}

/* Behind both tickets, centred on the front one. */
.burst {
  position: absolute;
  z-index: 0;
  left: calc(var(--w) / 2);
  top: calc(100% - var(--h) / 2);
  width: calc(var(--w) * 1.5);
  aspect-ratio: 1;
  border-radius: 50%;
  pointer-events: none;
  translate: -50% -50%;
}
.burst-2 {
  background: radial-gradient(circle, transparent 38%, rgba(var(--c-500-rgb), 0.55) 46%, transparent 60%);
  animation: ring-out 900ms var(--ease-out) both;
}
.burst-3 {
  width: calc(var(--w) * 1.6);
  background:
    radial-gradient(circle, rgba(var(--gold-rgb), 0.5), transparent 58%),
    repeating-conic-gradient(rgba(var(--gold-rgb), 0.55) 0deg 9deg, transparent 9deg 24deg);
  -webkit-mask: radial-gradient(circle closest-side, #000 46%, transparent 94%);
  mask: radial-gradient(circle closest-side, #000 46%, transparent 94%);
  animation: rays 3.2s var(--ease-out) both;
}
@keyframes ring-out {
  from { opacity: 1; scale: 0.6; }
  to { opacity: 0; scale: 1.3; }
}
@keyframes rays {
  0% { opacity: 0; rotate: 0deg; scale: 0.7; }
  15% { opacity: 1; scale: 1; }
  70% { opacity: 1; }
  100% { opacity: 0; rotate: 70deg; }
}
.ticket.lv-3 {
  animation: lift 700ms var(--ease-spring) both;
}
@keyframes lift {
  40% { transform: translateY(-8px) scale(1.03); }
}

/* The coating: foil over the cells, scratched off along the pointer. */
.coat {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  border-radius: var(--radius-m);
  cursor: crosshair;
  touch-action: none;
}
/* An empty ticket's coating is only printed: nothing to scratch until a card is bought. */
.coat.idle {
  cursor: default;
  pointer-events: none;
}
/* Fades only on its way off: a new card's coating is there at once, so its cells never show through. */
.coat.gone {
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-slow) var(--ease-out);
}
/* Dual-band metallic sheen crossing an untouched active card. */
.sheen {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-m);
  background: linear-gradient(
    108deg,
    transparent 32%,
    rgba(255, 255, 255, 0.16) 41%,
    rgba(255, 255, 255, 0.48) 48%,
    rgba(255, 255, 255, 0.12) 54%,
    transparent 62%
  ) 165% 0 / 260% 100% no-repeat;
  animation: coat-sheen 3s var(--ease-in-out) infinite;
  pointer-events: none;
}
@keyframes coat-sheen {
  0%, 52% { background-position: 165% 0; }
  100% { background-position: -65% 0; }
}

/* Quick-peel micro-keycap tucked at the ticket's foot once scratching starts: zero overlap with the 9 cells. */
.quick-peel {
  position: absolute;
  z-index: 3;
  left: 50%;
  bottom: 0;
  translate: -50% 50%;
  gap: 4px;
  padding: 0 13px;
  box-shadow:
    0 var(--key-lip-h) 0 var(--key-lip),
    0 6px 14px -4px rgba(var(--c-900-rgb), 0.32);
  animation: quick-in 200ms var(--ease-spring) both;
}
.quick-peel svg {
  color: var(--c-600);
}
@keyframes quick-in {
  from { opacity: 0; scale: 0.84; }
}

/* Result plaque stuck across the ticket's bottom edge, graded by celebration tier. */
.result {
  position: absolute;
  z-index: 3;
  left: 50%;
  bottom: 0;
  translate: -50% 50%;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 18px;
  box-sizing: border-box;
  border-radius: var(--radius-m);
  box-shadow: 0 4px 12px -4px rgba(var(--c-900-rgb), 0.36);
  font: 800 36px/48px var(--font-latin);
  /* Even digits, so the tag holds its width while the amount counts up. */
  font-variant-numeric: tabular-nums;
  animation: tag-in 420ms var(--ease-pop) 100ms both;
}
.result.light {
  background: var(--surface);
  --paper: 1;
  box-shadow: inset 0 0 0 1.5px var(--c-200), 0 4px 10px -4px rgba(var(--c-900-rgb), 0.24);
  color: var(--coral-ink);
}
.result.coral {
  background: linear-gradient(180deg, var(--c-400), var(--c-500));
  --paper: 0;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.55), 0 5px 14px -4px rgba(var(--c-500-rgb), 0.65);
  color: var(--ink);
}
:root[data-theme="circus"] .result.coral {
  background: linear-gradient(180deg, var(--c-700), var(--velvet));
  box-shadow: inset 0 1px 0 var(--rose-gold-edge), 0 5px 14px -4px rgba(var(--c-900-rgb), 0.55);
  color: var(--surface);
}
.result.dark {
  background: var(--grad-deep);
  --paper: 0;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.32), 0 6px 16px -4px rgba(var(--c-900-rgb), 0.45);
  color: var(--on-ink);
  text-shadow: 0 1px 2px rgba(var(--c-900-rgb), 0.4);
}
.result.gold {
  border: 2.5px solid transparent;
  background:
    linear-gradient(180deg, color-mix(in oklab, var(--gold-soft) 28%, #fff), var(--gold-soft) 56%, var(--gold)) padding-box,
    var(--frame-fill) var(--frame-at) / var(--frame-size) border-box;
  --paper: 0;
  box-shadow: inset 0 1.5px 0 rgba(255, 255, 255, 0.9), 0 6px 18px -4px rgba(var(--gold-rgb), 0.72);
  color: var(--ink);
  text-shadow: 0 1px 0 rgba(255, 255, 255, 0.8);
}
.result.gold svg {
  color: color-mix(in oklab, var(--gold) 74%, var(--c-700));
}
.result.landed {
  animation: tag-snap 240ms var(--ease-spring);
}
/* Words, not an amount: set in the text face. */
.result.word {
  font: 800 22px/48px var(--font);
  letter-spacing: 0.04em;
}
/* A miss and the coins back: the tag is just there. */
.result.still {
  animation: none;
}
@keyframes tag-in {
  from { opacity: 0; scale: 0.52; }
}
@keyframes tag-snap {
  45% { scale: 1.08; }
}

/* ---- the column beside the table: the same frame for both cards, the one not in front hidden in place */
.column {
  display: grid;
  min-width: 0;
}
.shelf {
  grid-area: 1 / 1;
  align-self: start;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.shelf.away {
  visibility: hidden;
}
.shelf .ui-label {
  margin-bottom: 8px;
}

/* ---- the album: 阿草's twenty stickers, recessed silhouette grooves for unowned, tilted die-cut stickers for owned */
.stickers {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.stickers li {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  box-sizing: border-box;
  border-radius: var(--radius-m);
  border: 1.5px dashed var(--c-200);
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: inset 0 2px 4px rgba(var(--c-900-rgb), 0.08);
}
.stickers .has {
  border: 0;
  background: var(--c-50);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: inset 0 1px 0 #fff, 0 1px 2px rgba(var(--c-900-rgb), 0.08);
}
/* Owned: the sticker in colour, stuck on a little crooked; it straightens and lifts under the pointer.
 * Contour only at rest: a fifth shadow pass over twenty tiles would drop frames during page turns. */
.stickers img {
  position: absolute;
  inset: 13%;
  width: 74%;
  height: 74%;
  object-fit: contain;
  filter: var(--contour);
  user-select: none;
  transition:
    rotate var(--dur-base) var(--ease-out),
    scale var(--dur-base) var(--ease-out),
    opacity var(--dur-base) var(--ease-out),
    filter var(--dur-base) var(--ease-out);
}
.stickers .has img {
  inset: 4%;
  width: 92%;
  height: 92%;
  rotate: var(--lean);
}
.stickers .has:hover img {
  rotate: 0deg;
  scale: 1.1;
  filter: var(--sticker);
}
/* Unowned: recessed silhouette impression in the slot, previewing softly on hover. */
.stickers li:not(.has) img {
  filter: grayscale(1) brightness(0.84) contrast(0.82);
  opacity: 0.44;
}
.stickers li:not(.has):hover img {
  filter: grayscale(0.35);
  opacity: 0.85;
  scale: 1.04;
}
.stickers .fresh {
  box-shadow: 0 0 0 2px var(--c-500), 0 0 12px rgba(var(--c-500-rgb), 0.48);
}
.stickers .fresh img {
  animation: cell-pop 560ms var(--ease-spring) 200ms both;
}

.album-foot {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
}
.pity {
  --near-glow: rgba(var(--c-500-rgb), 0.65);
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-2);
}
.pity span {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}
.pity b {
  margin-left: auto;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.pity span i {
  font: 800 var(--fs-label)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  font-style: normal;
  color: var(--ink-3);
}
.pity .ui-bar {
  height: 6px;
  margin-top: 4px;
}
.pity.near .ui-bar {
  overflow: visible;
}
.pity.near .ui-bar > i {
  box-shadow: 0 0 10px 1px var(--near-glow);
  animation: pity-breathe 2.6s var(--ease-in-out) infinite;
}
@keyframes pity-breathe {
  50% {
    box-shadow: 0 0 4px 0 color-mix(in srgb, var(--near-glow) 42%, transparent);
  }
}

.done {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  font-size: var(--fs-strong);
  color: var(--coral-ink);
}

/* Display cradle for 阿草's sweep NamePlate: a recessed --c-100 easel stand with a tactile pedestal ledge. */
.album-plate {
  --key-lip-h: 2px;
  --key-y: 0px;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 7px 10px 6px;
  border: 0;
  border-radius: var(--radius-m);
  background: linear-gradient(180deg, var(--c-50), var(--c-100));
  --paper: 1;
  box-shadow:
    0 var(--key-lip-h) 0 var(--c-200),
    0 4px 10px -4px rgba(var(--c-900-rgb), 0.18),
    inset 0 1px 0 rgba(255, 255, 255, 0.85);
  transform: translateY(var(--key-y));
  cursor: pointer;
  transition: transform var(--dur-release) var(--ease-spring), box-shadow var(--dur-release) var(--ease-spring);
}
.album-plate.locked {
  background: var(--c-100);
  --paper: 1;
}
.album-plate:hover {
  --key-y: -1px;
  background: linear-gradient(180deg, var(--surface), var(--c-50));
  --paper: 1;
}
.album-plate:active {
  --key-y: 2px;
  --key-lip-h: 0px;
  transition-duration: var(--dur-press);
}
.plate-stage {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform var(--dur-base) var(--ease-out);
}
.album-plate:hover .plate-stage {
  transform: translateY(-1px);
}
.album-plate.locked .plate-stage > :first-child {
  filter: grayscale(0.88) brightness(0.94);
}
.plate-lock {
  position: absolute;
  right: -5px;
  bottom: -3px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--surface);
  --paper: 1;
  box-shadow: 0 1px 3px rgba(var(--c-900-rgb), 0.24);
  color: var(--ink-2);
}
.plate-ledge {
  width: 56%;
  height: 3px;
  border-radius: 2px;
  background: var(--c-300);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  opacity: 0.7;
}
.album-plate:not(.locked) .plate-ledge {
  background: linear-gradient(90deg, transparent, var(--c-500), transparent);
  --paper: 0;
  opacity: 0.9;
}
.album-plate:focus-visible {
  outline: 2px solid var(--c-500);
  outline-offset: 2px;
}

/* ---- the bottom bar: the card's top prize, and the main key */
.top {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.top small {
  margin-right: 4px;
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
}
.top svg {
  color: var(--c-600);
}
.top b {
  font: 800 26px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.buy,
.peel,
.go {
  min-width: 176px;
}
.buy-cost {
  margin-left: 4px;
  color: inherit;
}

.calm .ticket,
.calm .stickers img,
.calm .album-plate,
.calm .plate-stage {
  transition: none;
}
.calm .ticket.deal,
.calm .ticket.lv-3,
.calm .cells .win,
.calm .quick-peel,
.calm .result,
.calm .stickers .fresh img,
.calm .pity.near .ui-bar > i {
  animation: none;
}
.calm .burst {
  display: none;
}

/* Compact desktop heights (e.g. 920×620 where panel height is 600px): 5-column sticker grid keeps the entire album,
 * pity bar, NamePlate stand and bottom .park-actions visible without scrolling or clipping. */
@container panel (max-height: 640px) {
  .floor {
    --floor-t: 4px;
    padding-bottom: 4px;
  }
  .shelf .ui-label {
    margin-bottom: 6px;
  }
  .stickers {
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 5px;
  }
  .album-foot {
    gap: 6px;
    padding-top: 7px;
  }
  .album-plate {
    padding: 5px 8px 5px;
  }
}

/* Narrow: the column goes under the table, the stickers in one row that scrolls sideways. */
@container panel (max-width: 760px) {
  .floor {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    --floor-l: 16px;
    --floor-t: 10px;
    padding: var(--floor-t) 16px 14px var(--floor-l);
  }
  .shelf .ui-label {
    margin-bottom: 6px;
  }
  .stickers {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 6px;
  }
  .stickers li {
    flex: none;
    width: 52px;
  }
  .album-foot {
    flex-direction: row;
    align-items: center;
    gap: 14px;
    padding-top: 4px;
  }
  .pity,
  .done {
    flex: 1;
  }
  .buy,
  .peel,
  .go {
    min-width: 140px;
  }
}

@container panel (max-height: 560px) {
  .floor {
    --floor-t: 4px;
    padding-bottom: 6px;
  }
  .buy,
  .peel,
  .go {
    height: 40px;
  }
  .top b {
    font-size: 22px;
  }
}
</style>
