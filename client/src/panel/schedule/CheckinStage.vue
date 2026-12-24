<script lang="ts">
/** The alpaca's last line, kept across days so two check-ins in a row never say the same thing. */
let lastLine = "";
</script>

<script setup lang="ts">
// Today's check-in, what the calendar (SchedulePage.vue) shows first each day until it is done: the calendar card at
// full size, turned to this week. Its coral head carries the day and what the month has paid, with 阿草 standing behind
// the sheet refusing; on the sheet today is a sealed card, the stage's one key, over this week's days. Pressing it
// turns the card over to 阿草's face for the prize as the check-in page does (CheckinPage.vue), and says `signed` once
// the turn is over. The page then folds the stage into the small calendar (fold): the coral and the white close in on
// the small calendar's head and sheet, today's card and the week fly into their squares, and the rest fades. Pressing
// today's square while it waits opens the stage back out of the small calendar (`from`).
// Once today is done the card can still be opened from the small calendar's month to look back over a month (`review`):
// the same card, its head the month and what it paid, its sheet the whole month with each day's 阿草 and shards. It
// turns to another month on its keys (`month`) and folds back on its title, its last key or Escape (`close`).
// The coral and the white are two flat layers under the type, so folding them only moves their edges (clip-path).
// Days are the server's, in the calendar's time zone (checkin.ts).
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import * as sfx from "../../audio/sfx";
import { alpacaSay } from "../../stores/alpaca";
import { checkin, checkins, error, online, status } from "../../stores/player";
import { reducedMotion } from "../../stores/theme";
import { ACHAO } from "../../ui/achao";
import Icon from "../../ui/Icon.vue";
import { EASE_IN_OUT, bump } from "../../ui/motion";
import type { CheckinMonth } from "../../net/api";
import { monthCells, pickLine, prizeTone, reactionOf, weekCells, weekdayName } from "../checkin";
import { CLEAR_AT, CLEAR_MS, FOLD_MS, UNFOLD_MS, boxIn, flight, insetOf, type Box, type FoldTarget } from "./checkinFold";

const props = defineProps<{
  from?: FoldTarget | null;
  /** The month looked back over ("YYYY-MM"), and its record once read; no month for today's check-in. */
  review?: string | null;
  record?: CheckinMonth | null;
}>();
const emit = defineEmits<{ busy: [on: boolean]; signed: []; month: [month: string]; close: [] }>();

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
/** Day tags in the tone of the prize: gold, wine, coral. */
const TAGS: Record<string, string> = { "tone-legendary": "gold", "tone-epic": "dark", "tone-rare": "" };
const tagOf = (prize: number) => TAGS[prizeTone(prize)];
/** The two biggest prizes wear the resonance card frames: gold, then rose. */
const FRAMES: Record<string, string> = { "tone-legendary": "frame-gold", "tone-epic": "frame-rose", "tone-rare": "" };
const frameOf = (prize: number) => FRAMES[prizeTone(prize)];
/** Stickers on the week lean a little, each day its own way. */
const leanOf = (day: number) => `${((day * 7) % 5) * 2 - 4}deg`;
const SPARKS = Array.from({ length: 12 }, (_, n) => ({
  angle: `${n * 30 + (n % 2) * 10}deg`,
  reach: `${118 + (n % 3) * 30}px`,
  icon: n % 3 === 1 ? "spark" : "shard",
  size: n % 3 === 0 ? 28 : n % 3 === 1 ? 20 : 23,
}));
/** 阿草 in the head before today is paid: it will not hand anything over. */
const HOST_IDLE = "拒绝";
/** The card lifts at least this long while the request is out, so the turn never comes as a jump. */
const ASK_MS = 360;
/** When the face comes round in the turn: 阿草's new face, the alpaca's line and the shake start here. */
const FACE_MS = 300;
const TURN_MS = 1100;
/** Long enough for the last day of the week to land. */
const DEAL_MS = 1000;
const EASE_IN = "cubic-bezier(0.7, 0, 0.84, 0)";
const EASE_POP = "cubic-bezier(0.34, 1.8, 0.64, 1)";
const HEAD_ROUND = "16px 16px 0 0";
const SHEET_ROUND = "0 0 16px 16px";

const root = ref<HTMLElement>();
const shade = ref<HTMLElement>();
const headLayer = ref<HTMLElement>();
const sheetLayer = ref<HTMLElement>();
const headEl = ref<HTMLElement>();
const sheetEl = ref<HTMLElement>();
const titleEl = ref<HTMLElement>();
const hostEl = ref<HTMLElement>();
const cardEl = ref<HTMLElement>();
const weekdaysEl = ref<HTMLElement>();
const errorEl = ref<HTMLElement>();
const tallyEl = ref<HTMLElement>();
const navEl = ref<HTMLElement>();

const calm = computed(() => reducedMotion.value);
const month = computed(() => (props.review ? props.record ?? null : checkins.value));
const week = computed(() => (month.value ? weekCells(month.value) : []));
const today = computed(() => checkins.value?.today ?? month.value?.today ?? "");
const dayNo = computed(() => Number(today.value.slice(8, 10)) || 0);
const monthNo = computed(() => Number(today.value.slice(5, 7)) || 0);
const weekday = computed(() => (today.value ? weekdayName(today.value) : ""));
const signedDays = computed(() => month.value?.days.length ?? 0);
const monthShards = computed(() => month.value?.days.reduce((n, d) => n + d.shards, 0) ?? 0);
/** The heartbeat's flag is the freshest; the month's covers the moment before the first status. */
const available = computed(() => status.value?.checkin?.available ?? month.value?.available ?? false);
/** What today paid, once it is paid. A month left over from yesterday shows nothing until it is fetched again. */
const result = computed(() => (available.value ? undefined : month.value?.days.find((d) => d.day === month.value?.today)));

/** Today's card is up and waiting for its result. */
const asking = ref(false);
const turning = ref(false);
/** The top prize shakes the stage. */
const jolt = ref(false);
/** 阿草 keeps its refusal until the card shows today's face. */
const holding = ref(false);
const hostFace = computed(() => {
  if (props.review) {
    const last = month.value?.days.at(-1);
    return last ? reactionOf(last.prize) : HOST_IDLE;
  }
  return holding.value || !result.value ? HOST_IDLE : reactionOf(result.value.prize);
});

// ---------------------------------------------------------------- looking back over a month
const thisMonth = computed(() => today.value.slice(0, 7));
const reviewYear = computed(() => props.review?.slice(0, 4) ?? "");
const reviewNo = computed(() => Number(props.review?.slice(5, 7)) || 0);
/** The month looked back over, its days blank until its record is read. */
const cells = computed(() =>
  props.review ? monthCells(month.value ?? { today: today.value, month: props.review, available: false, days: [] }) : []);
const rows = computed(() => Math.max(1, cells.value.length / 7));
/** The month `by` months from the one looked back over. */
function stepped(by: number): string {
  const [y, m] = (props.review ?? thisMonth.value).split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function onKey(e: KeyboardEvent): void {
  if (props.review && e.key === "Escape") {
    e.preventDefault();
    emit("close");
  }
}
/** The month's tally beside the card; today's prize joins it as the face comes round. */
const shownDays = computed(() => signedDays.value - (holding.value && result.value ? 1 : 0));
const shownShards = computed(() => monthShards.value - (holding.value && result.value ? result.value.shards : 0));
const daysStat = ref<HTMLElement>();
const shardsStat = ref<HTMLElement>();
const canSign = computed(() => available.value && online.value && !!month.value && !result.value && !asking.value && !turning.value);

let timers: ReturnType<typeof setTimeout>[] = [];
const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
const wait = (ms: number) => new Promise<void>((resolve) => later(ms, resolve));

async function sign() {
  if (!canSign.value) return;
  error.value = "";
  asking.value = true;
  holding.value = true;
  emit("busy", true);
  const [r] = await Promise.all([checkin(), new Promise((resolve) => setTimeout(resolve, calm.value ? 0 : ASK_MS))]);
  asking.value = false;
  if (!r) {
    holding.value = false;
    emit("busy", false);
    return;
  }
  const top = prizeTone(r.prize.index) === "tone-legendary";
  turning.value = true;
  sfx.flip();
  if (top) sfx.pageTurn();
  later(calm.value ? 0 : FACE_MS, () => {
    holding.value = false;
    bump(daysStat.value?.querySelector("b"));
    bump(shardsStat.value?.querySelector("b"));
    lastLine = pickLine(lastLine);
    alpacaSay(lastLine);
    jolt.value = top && !calm.value;
  });
  later(calm.value ? 0 : TURN_MS, () => {
    turning.value = false;
    jolt.value = false;
    emit("signed");
  });
}

// ---------------------------------------------------------------- arriving, folding into the calendar, opening out
let motions: Animation[] = [];
function play(el: Element | null | undefined, frames: Keyframe[], options: KeyframeAnimationOptions): void {
  if (el) motions.push(el.animate(frames, options));
}
/** Puts every motion at its end at once: the page has gone, or something else is about to move the stage. */
function finish(): void {
  for (const a of motions) {
    try {
      a.finish();
    } catch {
      a.cancel();
    }
  }
  motions = [];
}

/** The week deals in from Monday, the card drops onto the sheet and 阿草 comes up behind it. */
const dealing = ref(false);
function deal(): void {
  if (calm.value) return;
  dealing.value = false;
  requestAnimationFrame(() => {
    dealing.value = true;
    later(DEAL_MS, () => (dealing.value = false));
  });
}

/** The days of the week on the sheet, by date. */
const dayEls = () => [...(root.value?.querySelectorAll<HTMLElement>(".days > li[data-date]") ?? [])];

/** Sets `el` on `to` and fades it there over the fold. */
function flyTo(el: HTMLElement, to: Box, delay: number): void {
  const { dx, dy, s } = flight(boxIn(el, root.value!), to);
  play(el, [
    { transform: "none", opacity: 1 },
    { opacity: 1, offset: 0.72 },
    { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0 },
  ], { duration: FOLD_MS - delay, delay, easing: EASE_IN_OUT, fill: "forwards" });
}

/** Folds the stage into the small calendar `to`; resolves once it has cleared off it. */
async function fold(to: FoldTarget): Promise<void> {
  const el = root.value;
  if (!el || calm.value) return;
  finish();
  dealing.value = false;
  const w = el.clientWidth, h = el.clientHeight;
  const move = { duration: FOLD_MS, easing: EASE_IN_OUT, fill: "forwards" } as const;
  play(headLayer.value, [
    { clipPath: insetOf(boxIn(headEl.value!, el), w, h, HEAD_ROUND) },
    { clipPath: insetOf(boxIn(to.head, el), w, h, HEAD_ROUND) },
  ], move);
  play(sheetLayer.value, [
    { clipPath: insetOf(boxIn(sheetEl.value!, el), w, h, SHEET_ROUND) },
    { clipPath: insetOf(boxIn(to.sheet, el), w, h, SHEET_ROUND) },
  ], move);
  // What has no square of its own fades where it is; 阿草 ducks behind the sheet before the sheet moves off it.
  const away = { duration: 200, easing: EASE_IN, fill: "forwards" } as const;
  for (const part of [shade.value, weekdaysEl.value, errorEl.value, daysStat.value, shardsStat.value, tallyEl.value, navEl.value]) {
    play(part, [{ opacity: 1 }, { opacity: 0 }], away);
  }
  play(titleEl.value, [{ opacity: 1 }, { opacity: 0, transform: "scale(0.9)" }], away);
  play(hostEl.value, [{ translate: "0 0", opacity: 1 }, { translate: "0 56%", opacity: 0 }], { ...away, duration: 170 });
  dayEls().forEach((day, i) => {
    const square = to.cells.get(day.dataset.date ?? "");
    // Today's square on the sheet is only the card's place: the card itself goes.
    if (square && (day.dataset.date !== today.value || !cardEl.value)) flyTo(day, boxIn(square, el), i * (props.review ? 6 : 18));
    else play(day, [{ opacity: 1 }, { opacity: 0 }], { ...away, duration: 160 });
  });
  const square = to.cells.get(today.value);
  if (cardEl.value) {
    if (square) flyTo(cardEl.value, boxIn(square, el), 0);
    else play(cardEl.value, [{ opacity: 1 }, { opacity: 0, transform: "scale(0.9)" }], away);
  }
  // The coral and the white clear off as they close the last stretch, showing the small calendar coming in under them.
  const clear = { duration: FOLD_MS - CLEAR_AT + CLEAR_MS, delay: CLEAR_AT, easing: "linear", fill: "forwards" } as const;
  for (const layer of [headLayer.value, sheetLayer.value]) play(layer, [{ opacity: 1 }, { opacity: 0 }], clear);
  await wait(FOLD_MS + CLEAR_MS);
}

/** Fades the stage off where it is: there is no small month to fold into (a narrow panel), or no turned card to fold
 *  (offline, or checked in on another device). */
async function fade(): Promise<void> {
  if (!root.value || calm.value) return;
  finish();
  play(root.value, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: "ease-in", fill: "forwards" });
  await wait(220);
}

/** The fold played backwards: the stage opens out of the small calendar `from`. */
function unfold(from: FoldTarget): void {
  const el = root.value;
  if (!el || calm.value) return;
  finish();
  const w = el.clientWidth, h = el.clientHeight;
  const open = { duration: UNFOLD_MS, easing: EASE_IN_OUT, fill: "backwards" } as const;
  play(headLayer.value, [
    { clipPath: insetOf(boxIn(from.head, el), w, h, HEAD_ROUND), opacity: 0 },
    { opacity: 1, offset: 0.2 },
    { clipPath: insetOf(boxIn(headEl.value!, el), w, h, HEAD_ROUND), opacity: 1 },
  ], open);
  play(sheetLayer.value, [
    { clipPath: insetOf(boxIn(from.sheet, el), w, h, SHEET_ROUND), opacity: 0 },
    { opacity: 1, offset: 0.2 },
    { clipPath: insetOf(boxIn(sheetEl.value!, el), w, h, SHEET_ROUND), opacity: 1 },
  ], open);
  const late = [{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1 }];
  for (const part of [shade.value, titleEl.value, weekdaysEl.value, daysStat.value, shardsStat.value, tallyEl.value, navEl.value]) {
    play(part, late, open);
  }
  play(hostEl.value, [{ translate: "0 72%", opacity: 0 }, { translate: "0 0", opacity: 1 }],
    { duration: 460, delay: UNFOLD_MS * 0.6, easing: EASE_POP, fill: "backwards" });
  const comeFrom = (part: HTMLElement, square: Element | undefined, delay: number) => {
    if (!square) return play(part, late, open);
    const { dx, dy, s } = flight(boxIn(part, el), boxIn(square, el));
    play(part, [
      { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0 },
      { opacity: 1, offset: 0.3 },
      { transform: "none", opacity: 1 },
    ], { duration: UNFOLD_MS - delay, delay, easing: EASE_IN_OUT, fill: "backwards" });
  };
  dayEls().forEach((day, i) => comeFrom(day, day.dataset.date === today.value && cardEl.value ? undefined : from.cells.get(day.dataset.date ?? ""),
    i * (props.review ? 6 : 16)));
  if (cardEl.value) comeFrom(cardEl.value, from.cells.get(today.value), 0);
}

defineExpose({ deal, fold, fade, finish });

onMounted(() => {
  sfx.prime();
  if (props.from) unfold(props.from);
  window.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKey);
  timers.forEach(clearTimeout);
  timers = [];
  finish();
});
</script>

<template>
  <div ref="root" class="checkin-stage" :class="{ calm, jolt, dealing, review: !!review }" :data-overlay="review ? '' : undefined">
    <i ref="shade" class="layer shade" aria-hidden="true"></i>
    <i ref="headLayer" class="layer head-layer" aria-hidden="true"></i>
    <i ref="sheetLayer" class="layer sheet-layer" aria-hidden="true"></i>

    <section class="stage" :aria-label="review ? '签到记录' : '今日签到'">
      <header ref="headEl" class="head">
        <!-- Looking back: the month, folded back by pressing it, and what it paid. -->
        <div v-if="review" ref="titleEl" class="title">
          <button type="button" class="month-key" title="收起" aria-label="收起签到记录" @click="emit('close')">
            <span class="eyebrow" aria-hidden="true">CHECK-IN</span>
            <span class="date">
              <b>{{ reviewNo || "–" }}</b>
              <span class="when"><em>月</em><small>{{ reviewYear }}</small></span>
            </span>
          </button>
          <p ref="tallyEl" class="tally">
            <span>已签<b>{{ signedDays }}</b>天</span>
            <span><Icon name="shard" :size="18" /><b>{{ monthShards.toLocaleString("en-US") }}</b></span>
          </p>
        </div>
        <nav v-if="review" ref="navEl" class="review-nav" aria-label="翻月">
          <button type="button" class="ui-btn small nav-key" aria-label="上个月" title="上个月" @click="emit('month', stepped(-1))">
            <Icon name="back" :size="14" />
          </button>
          <button type="button" class="ui-btn small nav-key now-key" title="回到本月" :disabled="review === thisMonth"
            @click="emit('month', thisMonth)">今</button>
          <button type="button" class="ui-btn small nav-key" aria-label="下个月" title="下个月" :disabled="review >= thisMonth"
            @click="emit('month', stepped(1))">
            <Icon name="forward" :size="14" />
          </button>
          <button type="button" class="ui-btn small nav-key" aria-label="收起" title="收起" @click="emit('close')">
            <Icon name="shrink" :size="14" />
          </button>
        </nav>
        <div v-else ref="titleEl" class="title">
          <span class="eyebrow" aria-hidden="true">CHECK-IN</span>
          <h2 class="date">
            <b>{{ dayNo || "–" }}</b>
            <span class="when"><em>{{ monthNo || "–" }}月</em><small>{{ weekday }}</small></span>
          </h2>
        </div>
        <Transition name="host" mode="out-in" :css="!calm">
          <img :key="hostFace" ref="hostEl" class="host" :src="ACHAO[hostFace]" alt="" draggable="false" />
        </Transition>
      </header>

      <div ref="sheetEl" class="sheet">
        <!-- Looking back: the whole month, each day as the week shows it. -->
        <div v-if="review" class="month">
          <ol ref="weekdaysEl" class="weekdays" aria-hidden="true">
            <li v-for="(w, i) in WEEKDAYS" :key="w" :class="{ weekend: i >= 5 }">{{ w }}</li>
          </ol>
          <ol class="days month-days" :style="{ '--rows': rows }">
            <li
              v-for="(c, i) in cells" :key="c ? c.date : `pad-${i}`" :data-date="c?.date"
              :class="c ? [c.when, { weekend: i % 7 >= 5, missed: c.when === 'past' && !c.won }] : 'pad'"
              :aria-label="c ? `${c.day}日${c.won ? `，${c.won.shards} 碎片` : ''}` : undefined"
            >
              <span v-if="c?.won" class="tile" :class="frameOf(c.won.prize)">
                <span class="num">{{ c.day }}</span>
                <span class="won">
                  <img :src="ACHAO[reactionOf(c.won.prize)]" alt="" draggable="false" :style="{ rotate: leanOf(c.day) }" />
                  <b class="ui-tag amount" :class="tagOf(c.won.prize)">{{ c.won.shards }}</b>
                </span>
              </span>
              <span v-else-if="c" class="num">{{ c.day }}</span>
            </li>
          </ol>
        </div>
        <div v-else class="seat">
          <p ref="daysStat" class="stat">已签<b>{{ shownDays }}</b>天</p>
          <!-- Today: a sealed card, the stage's one key. -->
          <button
            ref="cardEl" type="button" class="card"
            :class="[result ? prizeTone(result.prize) : '', { open: canSign, asking, turn: turning && !calm, shown: !!result && !asking }]"
            :disabled="!canSign" :aria-label="result ? `${result.shards} 碎片` : '签到'" @click="sign"
          >
            <span class="flipper">
              <span class="face back">
                <i class="rule"></i>
                <span class="num">{{ dayNo || "" }}</span>
                <i class="mark"></i>
                <b>签到</b>
                <i v-if="canSign && !calm" class="sheen"></i>
              </span>
              <span class="face front" :class="result ? frameOf(result.prize) : ''">
                <span class="num">{{ dayNo || "" }}</span>
                <span v-if="result" class="won">
                  <img :src="ACHAO[reactionOf(result.prize)]" alt="" draggable="false" />
                  <b class="ui-tag amount" :class="tagOf(result.prize)"><Icon name="shard" :size="16" />{{ result.shards }}</b>
                </span>
              </span>
            </span>
            <template v-if="turning && !calm">
              <i class="ring" aria-hidden="true"></i>
              <span class="burst" aria-hidden="true">
                <i v-for="(s, n) in SPARKS" :key="n" :style="{ '--a': s.angle, '--d': s.reach }">
                  <Icon :name="s.icon" :size="s.size" />
                </i>
              </span>
            </template>
          </button>
          <p ref="shardsStat" class="stat"><Icon name="shard" :size="22" /><b>{{ shownShards.toLocaleString("en-US") }}</b></p>
          <p v-if="error" ref="errorEl" class="ui-error" role="alert">{{ error }}</p>
        </div>

        <div v-if="!review" class="week">
          <ol ref="weekdaysEl" class="weekdays" aria-hidden="true">
            <li v-for="(w, i) in WEEKDAYS" :key="w" :class="{ weekend: i >= 5 }">{{ w }}</li>
          </ol>
          <ol class="days">
            <li
              v-for="(c, i) in week" :key="c.date" :data-date="c.date"
              :class="[c.when, { out: c.out, weekend: c.weekend, missed: c.when === 'past' && !c.won && !c.out }]"
              :style="{ '--wave': i }"
            >
              <span v-if="c.won && c.when !== 'today'" class="tile" :class="frameOf(c.won.prize)">
                <span class="num">{{ c.day }}</span>
                <span class="won">
                  <img :src="ACHAO[reactionOf(c.won.prize)]" alt="" draggable="false" :style="{ rotate: leanOf(c.day) }" />
                  <b class="ui-tag amount" :class="tagOf(c.won.prize)">{{ c.won.shards }}</b>
                </span>
              </span>
              <span v-else class="num">{{ c.day }}</span>
            </li>
          </ol>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
/*
 * Over the whole calendar page, with the page's own margins: the calendar card at full size. The shade, the coral and
 * the white are layers of their own under the type, so that the fold can move their edges without touching what is on
 * them; at rest they cut out exactly the head and the sheet.
 */
.checkin-stage {
  --head-h: 184px;
  --card-h: 282px;
  /* How far today's card stands up into the head. */
  --card-rise: 64px;
  --pad-t: 12px;
  --pad-r: 20px;
  --pad-b: 18px;
  --pad-l: 16px;
  position: absolute;
  inset: 0;
  z-index: 6;
  isolation: isolate;
  display: flex;
  padding: var(--pad-t) var(--pad-r) var(--pad-b) var(--pad-l);
  box-sizing: border-box;
}
.checkin-stage.jolt {
  animation: jolt 520ms var(--ease-out);
}
.layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.shade {
  inset: var(--pad-t) var(--pad-r) var(--pad-b) var(--pad-l);
  border-radius: var(--radius-l);
  box-shadow: var(--shadow-paper);
}
.head-layer {
  z-index: 0;
  background: var(--grad-sky) 0 var(--pad-t) / 100% var(--head-h) no-repeat, var(--c-500);
  --paper: 0;
  clip-path: inset(var(--pad-t) var(--pad-r) calc(100% - var(--pad-t) - var(--head-h)) var(--pad-l) round var(--radius-l) var(--radius-l) 0 0);
}
/* Printed into the coral, faint and behind the type: halftone dots that grow toward the sheet. */
.head-layer::after {
  content: "";
  position: absolute;
  top: var(--pad-t);
  left: var(--pad-l);
  right: var(--pad-r);
  height: var(--head-h);
  background: #fff;
  --paper: 0;
  opacity: 0.32;
  mask:
    url("../../assets/patterns/halftone.svg") 0 -28px / 280px 140px repeat-x,
    linear-gradient(90deg, transparent 34%, #000 72%);
  mask-composite: intersect;
}
/* The Aulos look: the head is a night band (ui/tokens.css) as the small calendar's head it folds into, its dots in
   coral; scan lines in the full Aulos look. The band's layers are laid over the head alone. */
:root[data-theme="aulos"] .head-layer {
  background: var(--night-band);
  background-position: 0 var(--pad-t);
  background-size: 100% var(--head-h);
  background-repeat: no-repeat;
  background-color: #19181D;
}
:root[data-theme="circus"] .head-layer {
  background: var(--velvet-band);
  background-position: 0 var(--pad-t);
  background-size: 100% var(--head-h);
  background-repeat: no-repeat;
  background-color: var(--velvet);
  --paper: 1;
}
:root[data-theme="aulos"] .head-layer::after {
  background: var(--night-band-dots);
  opacity: 0.18;
}
:root[data-theme="circus"] .head-layer::after {
  background: var(--rose-gold-ink);
  opacity: 0.18;
}
:root[data-brand="aulos"] .head-layer::after {
  -webkit-mask: var(--scan-lines), linear-gradient(90deg, transparent 34%, #000 72%);
  mask: var(--scan-lines), linear-gradient(90deg, transparent 34%, #000 72%);
  -webkit-mask-composite: source-in;
  mask-composite: intersect;
  opacity: 0.14;
  animation: night-scan 1.6s steps(4, end) infinite;
}
:root[data-brand="aulos"] .calm .head-layer::after {
  animation: none;
}
:root[data-theme="aulos"] .head {
  --paper: 1;
}
:root[data-theme="circus"] .head {
  --paper: 1;
}
:root[data-theme="circus"] .eyebrow,
:root[data-theme="circus"] .when small,
:root[data-theme="circus"] .tally {
  color: var(--on-ink);
}
.sheet-layer {
  z-index: 2;
  background: var(--surface);
  --paper: 1;
  clip-path: inset(calc(var(--pad-t) + var(--head-h)) var(--pad-r) var(--pad-b) var(--pad-l) round 0 0 var(--radius-l) var(--radius-l));
}

/* The type and the objects. No z-index here, so 阿草 can stand between the coral and the white. */
.stage {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

/* ---- the head: the day, what the month has paid, and 阿草 behind the sheet with its face over the top */
.head {
  position: relative;
  flex: none;
  height: var(--head-h);
  box-sizing: border-box;
  padding: 22px 30px 20px;
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.title {
  position: relative;
  z-index: 3;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  transform-origin: 0 0;
}
.eyebrow {
  font: 800 12px/1 var(--font-latin);
  letter-spacing: 0.26em;
  color: var(--ink);
  opacity: 0.72;
}
.date {
  display: flex;
  align-items: flex-end;
  gap: 12px;
  margin: 12px 0 0;
  white-space: nowrap;
}
.date b {
  font: 800 128px/0.78 var(--font-latin);
  letter-spacing: -0.01em;
  color: #fff;
}
.when {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-bottom: 2px;
}
.when em {
  font: 800 var(--fs-heading)/1 var(--font);
  font-style: normal;
  color: #fff;
}
.when small {
  font: 800 var(--fs-number)/1 var(--font);
  color: var(--ink);
}
/* 阿草 stands behind the sheet: the sheet cuts it off at the waist, its head clears the top of the calendar. */
.host {
  position: absolute;
  z-index: 1;
  right: 44px;
  bottom: -60px;
  height: 212px;
  max-width: 212px;
  object-fit: contain;
  object-position: 50% 100%;
  rotate: 6deg;
  filter: var(--sticker-lg);
  pointer-events: none;
  user-select: none;
}
/* Swapping faces: it ducks behind the sheet and comes back up with the new one. */
.host-enter-active {
  transition: translate 460ms var(--ease-pop), rotate 460ms var(--ease-pop);
}
.host-leave-active {
  transition: translate 170ms var(--ease-in);
}
.host-enter-from,
.host-leave-to {
  translate: 0 72%;
}
.host-enter-from {
  rotate: -6deg;
}

/* ---- the sheet: today's card standing up into the head, this week under it */
.sheet {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0 28px 22px;
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
/* Today's card in the middle, the month's tally on either side of it. */
.seat {
  position: relative;
  z-index: 3;
  flex: 1;
  min-height: 0;
  margin-top: calc(-1 * var(--card-rise));
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  justify-items: center;
}
.stat {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: var(--card-rise) 0 0;
  font: 800 var(--fs-section)/1 var(--font);
  color: var(--ink-2);
  white-space: nowrap;
}
.stat b {
  display: inline-block;
  font: 800 64px/0.8 var(--font-latin);
  color: var(--ink);
}
.stat svg {
  align-self: center;
  color: var(--c-500);
}
.seat .ui-error {
  position: absolute;
  bottom: -4px;
  margin: 0;
}
.week {
  position: relative;
  z-index: 3;
  flex: none;
  margin-top: 22px;
}
.weekdays,
.days {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.weekdays {
  margin-bottom: 6px;
}
.weekdays li {
  text-align: center;
  font-size: var(--fs-label);
  font-weight: 800;
  color: var(--ink-3);
}
.weekdays .weekend {
  color: var(--coral-ink);
}
/* Each day a card in little, as the small calendar's squares are: they fly into them as the stage folds. */
.days li {
  position: relative;
  aspect-ratio: 0.78;
  box-sizing: border-box;
  border-radius: var(--radius-m);
}
/* In a wide, low panel the squares give up height for today's card. 545px is all the rest with the card at full size:
 * the panel's bar 46, the paddings 12 + 18 + 22, the head 184, the card 282 less its rise 64, the week's 22 + 17 + 6. */
.week .days li {
  width: 100%;
  max-height: max(17.5cqh, 100cqh - 545px);
}
/* A day still to come is an empty slot; weekends a step deeper, as the weekday row marks them. */
.days .future {
  background: var(--c-50);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.days .future.weekend {
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
/* A missed day is a slot left empty, drawn in dashes; today's is the card's place, in coral dashes. */
.days .missed {
  border: 2px dashed var(--c-200);
}
.days .today {
  border: 2px dashed var(--c-400);
}
/* A day of the week in another month: its check-ins are that month's, so it stays blank. */
.days .out {
  background: none;
  opacity: 0.45;
}
.num {
  position: absolute;
  z-index: 1;
  left: 8px;
  top: 6px;
  font: 800 var(--fs-number)/1 var(--font-latin);
  color: var(--ink);
}
/* Empty slots carry their numeral large and faint in the middle, like a printed calendar. */
.days li > .num {
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 32px;
  color: var(--c-300);
}
.days .future.weekend > .num {
  color: var(--c-400);
}
.days .missed > .num,
.days .out > .num {
  color: var(--ink-3);
  opacity: 0.5;
}
.days .today > .num {
  color: var(--coral-ink);
}

/* ---- a day checked in: 阿草's face from that day on a tile, what it paid on a tag in the prize's tone */
.tile {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border-radius: var(--radius-m);
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.tile.frame-gold,
.front.frame-gold,
.tile.frame-rose,
.front.frame-rose {
  border: 3px solid transparent;
  background: var(--tile-face) padding-box, var(--frame-fill) var(--frame-at) / var(--frame-size) border-box;
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.frame-gold {
  --tile-face: linear-gradient(180deg, #FFFBF1, var(--gold-soft));
}
.frame-rose {
  --tile-face: linear-gradient(180deg, var(--c-50), var(--c-200));
}
.tile .num {
  text-shadow: 0 0 2px #fff, 0 0 2px #fff;
}
.won {
  position: absolute;
  inset: 4px 4px 3px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
}
.won img {
  flex: 1;
  min-height: 0;
  max-width: 100%;
  object-fit: contain;
  filter: var(--sticker);
}
.amount {
  position: relative;
  margin-top: -14px;
  padding: 0 7px;
  font: 800 var(--fs-number)/20px var(--font-latin);
}

/* ---- today: a sealed card, its back a coral key that breathes while it can be pressed */
.card {
  --burst: var(--tone-glow, rgba(var(--c-500-rgb), 0.7));
  --lip: 5px;
  position: relative;
  /* In a low panel it shrinks to the room over the week, in its own proportions. */
  height: min(var(--card-h), 100%);
  aspect-ratio: 216 / 282;
  padding: 0;
  border: 0;
  border-radius: var(--radius-l);
  background: none;
  font: inherit;
  color: var(--ink);
  cursor: pointer;
  perspective: 960px;
}
/* WebKit before Safari 15 (older macOS) has no aspect-ratio: the card keeps its full width. */
@supports not (aspect-ratio: 1) {
  .card {
    width: 216px;
  }
}
.card:disabled {
  cursor: default;
}
.card.open::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: var(--glow-l);
  opacity: 0;
  pointer-events: none;
  animation: breathe 2.8s var(--ease-in-out) infinite;
}
.flipper {
  position: absolute;
  inset: 0;
  transform-style: preserve-3d;
  transform: rotateY(180deg);
  transition: translate var(--dur-release) var(--ease-spring);
}
.card.shown .flipper {
  transform: rotateY(0deg);
}
.face {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border-radius: var(--radius-l);
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}
.back {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding-top: 10px;
  overflow: hidden;
  transform: rotateY(180deg);
  background: linear-gradient(180deg, var(--c-400), var(--c-500));
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 var(--lip) 0 var(--c-600), var(--shadow-backlight);
  transition: box-shadow var(--dur-release) var(--ease-spring);
}
/* The seal: an inner rule and the A-SOUL mark, as on the backs the resonance deals. */
.back .rule {
  position: absolute;
  inset: 9px;
  border-radius: var(--radius-m);
  box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.6);
}
.back .num {
  left: 20px;
  top: 18px;
  font-size: 22px;
  color: #fff;
}
.back .mark {
  width: 58%;
  aspect-ratio: 3.172;
  background: #fff;
  --paper: 0;
  color: var(--ground-ink, currentColor);
  filter: drop-shadow(0 1px 1px rgba(var(--c-900-rgb), 0.2));
  mask: url("../../assets/brand/asoul-logo.svg") center / contain no-repeat;
  -webkit-mask: url("../../assets/brand/asoul-logo.svg") center / contain no-repeat;
}
.back b {
  font: 800 var(--fs-section)/1 var(--font);
  letter-spacing: 0.3em;
  text-indent: 0.3em;
  transition: opacity var(--dur-press) var(--ease-out);
}
/* Once pressed the card shows only its seal. */
.card:is(.asking, .turn) .back b {
  opacity: 0;
}
/* A band of light keeps crossing it while it waits to be pressed. */
.back .sheen {
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 38%, rgba(255, 255, 255, 0.5) 50%, transparent 62%) 160% 0 / 260% 100% no-repeat;
  animation: back-sheen 3.2s var(--ease-in-out) infinite;
  pointer-events: none;
}
/* A key under the pointer: up a pixel on a pixel more lip, its face a step lighter. */
.card.open:hover .flipper {
  translate: 0 -1px;
}
.card.open:hover .back {
  --lip: 6px;
  background: linear-gradient(180deg, color-mix(in oklab, var(--c-400) 70%, #fff), var(--c-400));
  --paper: 0;
}
.card.open:active .flipper {
  translate: 0 4px;
  transition-duration: var(--dur-press);
}
.card.open:active .back {
  --lip: 1px;
  transition-duration: var(--dur-press);
}
/* Offline, or the month is still on its way: a flat card that cannot be pressed. */
.card:disabled:not(.asking, .turn, .shown) .back {
  background: var(--c-100);
  --paper: 1;
  box-shadow: none;
}
.card:disabled:not(.asking, .turn, .shown) .back :is(b, .num) {
  color: var(--ink-3);
}
.card:disabled:not(.asking, .turn, .shown) .back .mark {
  background: var(--c-300);
  --paper: 1;
  filter: none;
}
.card:disabled:not(.asking, .turn, .shown) .back .rule {
  box-shadow: inset 0 0 0 1.5px var(--c-200);
}

/* The face: 阿草 for today's prize and what it paid. Once turned it is a thing on the sheet, not a key: no lip. */
.front {
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 12px 26px -14px rgba(var(--shadow-rgb), 0.45);
}
.front.frame-gold,
.front.frame-rose {
  border-width: 5px;
}
.front .num {
  left: 16px;
  top: 14px;
  font-size: 22px;
  text-shadow: 0 0 2px #fff, 0 0 2px #fff;
}
.front .won {
  inset: 22px 14px 18px;
}
.front .amount {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: -20px;
  padding: 0 12px;
  border-radius: var(--radius-m);
  font-size: 24px;
  line-height: 34px;
}
.front .amount svg {
  stroke-width: 0;
  fill: currentColor;
}

/* Pressed: the card rises off the sheet while the server answers. */
.asking .flipper {
  animation: card-lift 420ms var(--ease-in-out) infinite alternate;
}
/* The turn: a flash as the face comes round, a ring, and shards thrown out of the card. */
.turn .flipper {
  transform: rotateY(0deg);
  animation: card-turn 760ms both;
}
.turn .front::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: #fff;
  --paper: 0;
  pointer-events: none;
  animation: turn-flash 760ms var(--ease-out) both;
}
.turn .won img {
  animation: sticker-pop 560ms var(--ease-spring) 300ms both;
}
.ring {
  position: absolute;
  z-index: 2;
  left: 50%;
  top: 50%;
  width: 150%;
  aspect-ratio: 1;
  translate: -50% -50%;
  border-radius: 50%;
  box-shadow: 0 0 0 4px var(--burst), inset 0 0 26px var(--burst);
  opacity: 0;
  pointer-events: none;
  animation: turn-ring 680ms var(--ease-out) 260ms both;
}
.burst {
  --far: 1;
  position: absolute;
  z-index: 3;
  left: 50%;
  top: 50%;
  pointer-events: none;
}
.tone-legendary .burst {
  --far: 1.5;
}
.burst i {
  position: absolute;
  left: 0;
  top: 0;
  rotate: var(--a);
  transform-origin: 0 0;
}
.burst svg {
  position: absolute;
  left: 0;
  top: 0;
  stroke-width: 0;
  fill: var(--burst);
  filter: drop-shadow(0 0 1px #fff) drop-shadow(0 0 2px #fff);
  animation: burst-fly 760ms var(--ease-out) 260ms both;
}

/* ---- arriving with the page: the week deals in from Monday, the card drops onto the sheet, 阿草 comes up */
.dealing .days > li {
  animation: deal-in 440ms var(--ease-out) calc(200ms + var(--wave) * 34ms) both;
}
.dealing .weekdays,
.dealing .title {
  animation: fade-in 320ms var(--ease-out) 120ms both;
}
.dealing .card {
  animation: card-drop 620ms var(--ease-spring) 140ms both;
}
.dealing .host {
  animation: host-up 520ms var(--ease-pop) 320ms both;
}
@keyframes deal-in {
  from { opacity: 0; transform: translateY(14px) scale(0.9); }
}
@keyframes fade-in {
  from { opacity: 0; }
}
@keyframes card-drop {
  from { opacity: 0; transform: translateY(-26px) rotate(-3deg) scale(1.05); }
}
@keyframes host-up {
  from { translate: 0 72%; }
}

/*
 * Every step names the same functions in the same order, so the angle itself is interpolated.
 * Speeds up into edge-on, overshoots past face-up and settles: a damped spring written out by hand.
 */
@keyframes card-turn {
  0% { transform: rotateY(180deg) scale(1.04); animation-timing-function: cubic-bezier(0.45, 0, 0.9, 0.55); }
  40% { transform: rotateY(90deg) scale(1.12); animation-timing-function: cubic-bezier(0.15, 0.6, 0.35, 1); }
  72% { transform: rotateY(-14deg) scale(1.05); animation-timing-function: cubic-bezier(0.45, 0, 0.55, 1); }
  88% { transform: rotateY(5deg) scale(1); animation-timing-function: cubic-bezier(0.45, 0, 0.55, 1); }
  100% { transform: rotateY(0deg) scale(1); }
}
@keyframes card-lift {
  from { transform: rotateY(180deg) translateY(0) scale(1); }
  to { transform: rotateY(180deg) translateY(-8px) scale(1.04); }
}
@keyframes back-sheen {
  0%, 55% { background-position: 160% 0; }
  100% { background-position: -60% 0; }
}
@keyframes turn-flash {
  0%, 30% { opacity: 0; }
  42% { opacity: 0.95; }
  100% { opacity: 0; }
}
@keyframes turn-ring {
  0% { opacity: 1; scale: 0.3; }
  100% { opacity: 0; scale: 1.5; }
}
@keyframes burst-fly {
  0% { opacity: 0; translate: -50% -50%; scale: 0.2; }
  20% { opacity: 1; }
  100% { opacity: 0; translate: calc(var(--d) * var(--far) - 50%) -50%; scale: 1; }
}
@keyframes sticker-pop {
  0% { transform: scale(0.7); }
  55% { transform: scale(1.14); }
  100% { transform: none; }
}
@keyframes jolt {
  0%, 100% { transform: none; }
  15% { transform: translate(-6px, 1px); }
  30% { transform: translate(5px, -2px); }
  45% { transform: translate(-4px, 2px); }
  60% { transform: translate(3px, -1px); }
  80% { transform: translate(-1px, 1px); }
}
.calm .card.open::before {
  opacity: 0.6;
  animation: none;
}

/* ---- looking back over a month: a lower head with the month and its tally, the whole month on the sheet */
.checkin-stage.review {
  --head-h: 148px;
}
.review .head {
  padding: 18px 24px 16px 28px;
}
.review .title {
  gap: 10px;
}
/* The month folds the card back: a key in the coral, lifting and brightening like the other keys. */
.month-key {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: translate var(--dur-fast, 160ms) var(--ease-out), filter var(--dur-fast, 160ms) var(--ease-out);
}
.month-key:hover {
  translate: 0 -1px;
  filter: brightness(1.06);
}
.month-key:active {
  translate: 0 1px;
}
.month-key:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 4px;
  border-radius: var(--radius-s);
}
.review .date {
  margin-top: 10px;
}
.review .date b {
  font-size: 84px;
}
.tally {
  display: flex;
  align-items: baseline;
  gap: 18px;
  margin: 0;
  font: 800 var(--fs-label)/1 var(--font);
  color: var(--ink);
  white-space: nowrap;
}
.tally span {
  display: flex;
  align-items: baseline;
  gap: 4px;
}
.tally b {
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: #fff;
}
.tally svg {
  align-self: center;
  color: #fff;
}
.review-nav {
  position: absolute;
  z-index: 3;
  top: 18px;
  right: 22px;
  display: flex;
  gap: 4px;
}
.nav-key {
  --key-lip: var(--c-600);
  --key-lip-h: 2px;
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
}
.now-key {
  color: var(--coral-ink);
}
.review .host {
  right: 190px;
  bottom: -46px;
  height: 168px;
  max-width: 168px;
}
.month {
  position: relative;
  z-index: 3;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding-top: 16px;
}
.month-days {
  flex: 1;
  min-height: 0;
  grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
  gap: 8px;
}
.month-days li {
  aspect-ratio: auto;
  min-height: 0;
}
.month-days .pad {
  border: 0;
}
.month-days li > .num {
  font-size: 22px;
}
.month-days .won {
  inset: 3px 3px 2px;
}
.month-days .amount {
  margin-top: -10px;
  padding: 0 5px;
  font-size: var(--fs-caption);
  line-height: 16px;
}
.month-days .tile .num {
  left: 6px;
  top: 4px;
  font-size: var(--fs-caption);
}
:root[data-theme="circus"] .stat svg {
  color: var(--c-700);
}
:root[data-theme="circus"] .days .today {
  border-color: var(--c-700);
}
:root[data-theme="circus"] .tile .num,
:root[data-theme="circus"] .front .num {
  text-shadow: 0 0 2px var(--surface), 0 0 2px var(--surface);
}
:root[data-theme="circus"] .front {
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge), 0 12px 26px -14px rgba(var(--c-900-rgb), 0.35);
}
:root[data-theme="circus"] .frame-rose {
  --tile-face: linear-gradient(180deg, var(--surface), var(--c-100));
}
:root[data-theme="circus"] .back {
  background: var(--velvet-band);
  box-shadow: 0 var(--lip) 0 var(--c-900), 0 7px 16px -5px rgba(var(--c-900-rgb), 0.55);
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .back .rule {
  box-shadow: inset 0 0 0 1.5px var(--rose-gold-edge);
}
:root[data-theme="circus"] .back .num,
:root[data-theme="circus"] .back b {
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .back .mark {
  background: var(--rose-gold);
}
:root[data-theme="circus"] .card.open:hover .back {
  background: linear-gradient(180deg, var(--c-700), var(--velvet));
}
:root[data-theme="circus"] .turn .front::after {
  background: var(--surface);
}
:root[data-theme="circus"] .nav-key {
  --key-lip: var(--c-900);
}
</style>
