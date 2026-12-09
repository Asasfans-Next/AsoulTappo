<script setup lang="ts">
// Two bands that sweep out from behind the sidebar. cover() ends with the page
// hidden, which is when MainPanel swaps it; reveal() carries on off to the right.
// Under the Aulos look a page turn is a change of channel instead: the page goes out like an old screen, squeezed to a
// bright line that shrinks to nothing; the next page's title comes up split in colour for two frames, and the screen
// opens from that line onto the page.
import { onBeforeUnmount, ref } from "vue";
import { currentTheme } from "../stores/uiTheme";
import { EASE_IN_OUT as EASE } from "../ui/motion";

defineProps<{ title: string; label: string }>();

const LEFT = "translateX(-112%)";
const HOME = "translateX(0)";
const RIGHT = "translateX(112%)";
/** Opening the panel gets the full sweep; everyday page turns stay out of the way. */
const OPEN = { revealMs: 315, lagMs: 52 };
const TURN = { revealMs: 455, lagMs: 36 };
const COVER_MS = 395;

const root = ref<HTMLElement>();
const under = ref<HTMLElement>();
const over = ref<HTMLElement>();
const line = ref<HTMLElement>();

// ---- the Aulos channel change
const channel = () => currentTheme() === "aulos";
/** The night over the page, but for a slit from `top` to `bottom` (% of its height) the page shows through. */
const slit = (top: number, bottom: number) =>
  `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, 0 ${top}%, 100% ${top}%, 100% ${bottom}%, 0 ${bottom}%, 0 ${top}%)`;
const OPEN_SLIT = slit(0, 100);
const SHUT_SLIT = slit(50, 50);
const OFF_MS = 150;
const LINE_MS = 230;
const ON = { opening: 360, turn: 280 };
const SPLIT = "-3px 0 rgb(64 236 255 / 0.85), 3px 0 rgb(255 52 196 / 0.85)";
const SPLIT_BACK = "3px 0 rgb(64 236 255 / 0.85), -3px 0 rgb(255 52 196 / 0.85)";

function channelOff(): Animation[] {
  return [
    over.value!.animate([{ transform: HOME, clipPath: OPEN_SLIT }, { transform: HOME, clipPath: SHUT_SLIT }],
      { duration: OFF_MS, easing: "cubic-bezier(0.55, 0, 0.8, 0.3)", fill: "both" }),
    line.value!.animate([
      { opacity: 0, transform: "scaleX(1)" },
      { opacity: 0, transform: "scaleX(1)", offset: 0.6 },
      { opacity: 1, transform: "scaleX(1)", offset: 0.66 },
      { opacity: 1, transform: "scaleX(0.02)", offset: 0.92 },
      { opacity: 0, transform: "scaleX(0)" },
    ], { duration: LINE_MS, fill: "both" }),
  ];
}
function channelOn(opening: boolean): Animation[] {
  const duration = opening ? ON.opening : ON.turn;
  const word = root.value!.querySelector<HTMLElement>(".title");
  return [
    over.value!.animate([
      { transform: HOME, clipPath: SHUT_SLIT },
      { transform: HOME, clipPath: SHUT_SLIT, offset: 0.46, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
      { transform: HOME, clipPath: OPEN_SLIT },
    ], { duration, fill: "both" }),
    ...(word ? [word.animate([
      { opacity: 1, textShadow: SPLIT, translate: "3px 0" },
      { opacity: 1, textShadow: SPLIT_BACK, translate: "-3px 0", offset: 0.06 },
      { opacity: 1, textShadow: "none", translate: "0 0", offset: 0.12 },
      { opacity: 1, textShadow: "none", translate: "0 0", offset: 0.44 },
      { opacity: 0, textShadow: "none", translate: "0 0", offset: 0.56 },
      { opacity: 0, textShadow: "none", translate: "0 0" },
    ], { duration, easing: "steps(1, end)", fill: "both" })] : []),
    line.value!.animate([
      { opacity: 0, transform: "scaleX(1)" },
      { opacity: 0, transform: "scaleX(1)", offset: 0.44 },
      { opacity: 1, transform: "scaleX(1)", offset: 0.47 },
      { opacity: 0, transform: "scaleX(1)", offset: 0.62 },
      { opacity: 0, transform: "scaleX(1)" },
    ], { duration, fill: "both" }),
  ];
}
let held: Animation[] = [];
/** Bumped on every cover so the title's letters rise again. */
const take = ref(0);
let revealing = false;
let rewound = false;

const show = (visible: boolean) => {
  if (root.value) root.value.style.visibility = visible ? "visible" : "hidden";
};
const settled = (list: Animation[]) => Promise.allSettled(list.map((a) => a.finished));
function sweep(first: HTMLElement, second: HTMLElement, from: string, to: string, duration: number, lag: number): Animation[] {
  return [first, second].map((el, i) =>
    el.animate([{ transform: from }, { transform: to }], { duration, delay: i * lag, easing: EASE, fill: "both" }),
  );
}

/** Start out covered, for the panel's opening frame. */
function hold() {
  take.value++;
  show(true);
  held = channel()
    ? [over.value!.animate([{ transform: HOME, clipPath: SHUT_SLIT }], { duration: 0, fill: "forwards" })]
    : [under.value!, over.value!].map((el) => el.animate([{ transform: HOME }], { duration: 0, fill: "forwards" }));
}

async function cover() {
  take.value++;
  show(true);
  held = channel() ? channelOff() : sweep(under.value!, over.value!, LEFT, HOME, COVER_MS, TURN.lagMs);
  await settled(held);
}

/** Resolves true when rewind() sent the bands back, which leaves the page covered again. */
async function reveal(opening: boolean): Promise<boolean> {
  const { revealMs, lagMs } = opening ? OPEN : TURN;
  const previous = held;
  held = channel() ? channelOn(opening) : sweep(over.value!, under.value!, HOME, RIGHT, revealMs, lagMs);
  previous.forEach((a) => a.cancel());
  revealing = true;
  rewound = false;
  await settled(held);
  revealing = false;
  if (rewound) return true;
  held.forEach((a) => a.cancel());
  held = [];
  show(false);
  return false;
}

function rewind() {
  if (!revealing || rewound) return;
  rewound = true;
  held.forEach((a) => a.reverse());
}

onBeforeUnmount(() => held.forEach((animation) => animation.cancel()));

defineExpose({ hold, cover, reveal, rewind });
</script>

<template>
  <div ref="root" class="shutter" aria-hidden="true">
    <div ref="under" class="band under"></div>
    <i ref="line" class="line"></i>
    <div ref="over" class="band over">
      <span :key="take" class="title">
        <b><i v-for="(c, n) in [...title]" :key="n" :style="{ '--n': n }">{{ c }}</i></b>
        <small>{{ label }}</small>
      </span>
    </div>
  </div>
</template>

<style scoped>
.shutter {
  position: absolute;
  inset: 0;
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
  visibility: hidden;
}
.band {
  position: absolute;
  top: -2px;
  bottom: -2px;
  left: -8%;
  width: 116%;
  transform: translateX(-112%);
  will-change: transform;
}
.under {
  background: var(--c-200);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.over {
  background: var(--c-500);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  overflow: hidden;
}
.title {
  position: absolute;
  left: calc(50% + var(--side-w) / 2);
  top: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translate(-50%, -50%);
  white-space: nowrap;
}
.title b {
  display: flex;
  font: 800 112px/0.9 var(--font-latin);
  letter-spacing: 0.01em;
  color: #fff;
}
/* Letter by letter, the same rise as the draw's opening title. */
.title i {
  display: block;
  font-style: normal;
  animation: letter-rise 420ms var(--ease-spring) calc(60ms + var(--n) * 24ms) both;
}
.title small {
  margin-top: 6px;
  font: 800 var(--fs-title) var(--font);
  color: var(--ink);
}
/* The Aulos channel change: the bright line the screen goes out to and comes on from, across the page's width. */
.line {
  position: absolute;
  top: calc(50% - 1px);
  left: var(--side-w);
  right: 0;
  height: 2px;
  z-index: 2;
  opacity: 0;
  background: #fff;
  box-shadow: 0 0 0 1px rgb(255 214 190 / 0.35);
}
:root[data-brand="aulos"] .title i {
  animation: none;
}
/* The Aulos look: the bands are the night, the title coral on it, flat. */
:root[data-theme="aulos"] .under {
  background: #232228;
}
:root[data-theme="aulos"] .over {
  background: linear-gradient(180deg, #1B1A1F, #111013);
  --paper: 1;
}
:root[data-theme="aulos"] .title b {
  color: var(--coral-paper);
}
:root[data-theme="aulos"] .title small {
  color: var(--ink-paper-2);
}
@keyframes letter-rise {
  0% { opacity: 0; transform: translateY(60%) scaleY(1.3); }
  100% { opacity: 1; transform: none; }
}
</style>
