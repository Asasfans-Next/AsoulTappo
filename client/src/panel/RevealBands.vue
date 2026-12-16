<script setup lang="ts">
// The diagonal coral stage curtains, played for a draw: three pleats sweep across the scene with a
// travelling silk gleam while the request runs, then peel away to the right to unveil the board.
// They say nothing about the result; every tile is face down until it is turned. Over the Aulos pool (`night`) they are
// of its stage's dark, seamed and lettered in its title's fire. Under the circus look they are the theatre curtain
// (CurtainStage.vue) instead, hauled open onto the board.
import { onBeforeUnmount, ref } from "vue";
import { currentTheme } from "../stores/uiTheme";
import { EASE_IN_OUT } from "../ui/motion";
import Icon from "../ui/Icon.vue";
import CurtainStage from "./CurtainStage.vue";

const props = defineProps<{ count: number; night?: boolean }>();

const LEFT = "translateX(-115%)";
const HOME = "translateX(0)";
const RIGHT = "translateX(115%)";
const COVER_MS = 230;
const LEAVE_MS = 350;
const COVER_LAG_MS = 34;
const LEAVE_LAG_MS = 38;
const COVER_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const TITLE = [..."RESONANCE"];
const CURTAIN_COVER_MS = 360;
const CURTAIN_OPEN_MS = 820;

const root = ref<HTMLElement>();
const under = ref<HTMLElement>();
const mid = ref<HTMLElement>();
const over = ref<HTMLElement>();
const curtain = ref<InstanceType<typeof CurtainStage>>();
/** Whether this draw is opened by the theatre curtain, settled as it covers. */
const theatre = ref(false);
/** Bumped on every cover so the title's letters and silk gleam replay cleanly. */
const take = ref(0);

const done = (list: Animation[]) => Promise.allSettled(list.map((a) => a.finished)).then(() => undefined);
function slide(els: HTMLElement[], from: string, to: string, duration: number, lag: number, easing: string): Animation[] {
  return els.map((el, i) =>
    el.animate([{ transform: from }, { transform: to }], { duration, delay: i * lag, easing, fill: "both" }),
  );
}

let held: Animation[] = [];
function hold(list: Animation[]) {
  held.forEach((a) => a.cancel());
  held = list;
  return done(list);
}

/** Diagonal curtains snap shut from the left, title rises, silk gleam sweeps across. */
function cover(): Promise<void> {
  if (!root.value || !under.value || !mid.value || !over.value) return Promise.resolve();
  take.value += 1;
  theatre.value = !props.night && currentTheme() === "circus";
  root.value.style.visibility = "visible";
  if (theatre.value) return curtain.value?.cover(CURTAIN_COVER_MS) ?? Promise.resolve();
  return hold(slide([under.value, mid.value, over.value], LEFT, HOME, COVER_MS, COVER_LAG_MS, COVER_EASE));
}

/** Curtains peel away to the right in reverse pleat order, unveiling the board. */
async function leave(): Promise<void> {
  if (!root.value || !under.value || !mid.value || !over.value) return;
  if (theatre.value) await curtain.value?.reveal(CURTAIN_OPEN_MS);
  else await hold(slide([over.value, mid.value, under.value], HOME, RIGHT, LEAVE_MS, LEAVE_LAG_MS, EASE_IN_OUT));
  // The page may have gone during the sweep (the panel closed).
  if (root.value) root.value.style.visibility = "hidden";
}

onBeforeUnmount(() => hold([]));

defineExpose({ cover, leave });
</script>

<template>
  <div ref="root" class="bands" :class="{ night, theatre }" aria-hidden="true">
    <div ref="under" class="band under"></div>
    <div ref="mid" class="band mid"></div>
    <div ref="over" class="band over">
      <i :key="`g-${take}`" class="gleam"></i>
      <i class="seam-top"></i>
      <i class="seam-bot"></i>
      <span :key="take" class="title">
        <b class="letters"><i v-for="(c, n) in TITLE" :key="n" :style="{ '--n': n }">{{ c }}</i></b>
        <small class="sub">
          <i class="rule"></i>
          <Icon name="spark" :size="14" />
          <span>共鸣 ×{{ count }}</span>
          <Icon name="spark" :size="14" />
          <i class="rule"></i>
        </small>
      </span>
    </div>
    <CurtainStage v-show="theatre" ref="curtain">
      <span :key="`c-${take}`" class="title">
        <b class="letters"><i v-for="(c, n) in TITLE" :key="n" :style="{ '--n': n }">{{ c }}</i></b>
        <small class="sub">
          <i class="rule"></i>
          <Icon name="spark" :size="14" />
          <span>共鸣 ×{{ count }}</span>
          <Icon name="spark" :size="14" />
          <i class="rule"></i>
        </small>
      </span>
    </CurtainStage>
  </div>
</template>

<style scoped>
.bands {
  position: absolute;
  inset: 0;
  z-index: 8;
  overflow: hidden;
  pointer-events: none;
  visibility: hidden;
}
/* Skewed via clip-path with >6% corner safety margin at rest, keeping typography inside crisp and unskewed. */
.band {
  position: absolute;
  top: -2px;
  bottom: -2px;
  left: -14%;
  width: 128%;
  overflow: hidden;
  clip-path: polygon(6% 0, 100% 0, 94% 100%, 0 100%);
  transform: translateX(-115%);
  will-change: transform;
}
.under {
  background: var(--c-200);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.mid {
  background: linear-gradient(108deg, var(--c-300), color-mix(in oklab, var(--c-300) 55%, #fff));
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.over {
  background: linear-gradient(108deg, var(--c-400) 0%, var(--c-500) 42%, var(--c-600) 100%);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
/* Travelling diagonal silk luster that bridges cover() into leave(). */
.gleam {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    108deg,
    transparent 32%,
    rgba(255, 255, 255, 0.12) 41%,
    rgba(255, 255, 255, 0.36) 48%,
    rgba(255, 255, 255, 0.1) 54%,
    transparent 63%
  ) 140% 0 / 240% 100% no-repeat;
  animation: gleam-sweep 520ms var(--ease-out) 90ms both;
}
.seam-top,
.seam-bot {
  position: absolute;
  left: 8%;
  right: 8%;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.45) 25%, rgba(255, 255, 255, 0.45) 75%, transparent);
}
.seam-top { top: 20%; }
.seam-bot { bottom: 20%; }
.title {
  position: absolute;
  z-index: 2;
  left: 50%;
  top: 50%;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translate(-50%, -50%);
  white-space: nowrap;
}
.letters {
  display: flex;
  font: 800 clamp(64px, 17cqw, 112px)/0.9 var(--font-latin);
  letter-spacing: 0.015em;
  color: #fff;
  text-shadow: 0 3px 0 rgba(var(--c-900-rgb), 0.14);
}
.letters i {
  display: block;
  font-style: normal;
  animation: letter-rise 400ms var(--ease-spring) calc(48ms + var(--n) * 22ms) both;
}
.sub {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 4px 16px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.48);
  font: 800 var(--fs-heading)/1.1 var(--font);
  color: var(--ink);
  animation: label-in 300ms var(--ease-out) 110ms both;
}
.sub :deep(svg) {
  stroke-width: 0;
  fill: #fff;
}
.rule {
  width: 18px;
  height: 1.5px;
  border-radius: 1px;
  background: rgba(var(--c-900-rgb), 0.28);
}

/* Of the Aulos stage's dark: graphite pleats, their seams and the travelling gleam in the title's fire. */
.night .under {
  background: #141416;
}
.night .mid {
  background: linear-gradient(108deg, #1c1c20, #29292e);
}
.night .over {
  background: linear-gradient(108deg, #26262b 0%, #141416 55%, #0a0a0b 100%);
}
.night .gleam {
  background-image: linear-gradient(
    108deg,
    transparent 32%,
    rgb(255 150 70 / 0.08) 41%,
    rgb(255 170 90 / 0.3) 48%,
    rgb(255 150 70 / 0.06) 54%,
    transparent 63%
  );
}
.night .seam-top,
.night .seam-bot {
  background: linear-gradient(90deg, transparent, rgb(255 150 70 / 0.55) 25%, rgb(255 150 70 / 0.55) 75%, transparent);
}
.night .letters {
  text-shadow: 0 0 18px rgb(255 120 40 / 0.45);
}
.night .sub {
  background: rgb(255 255 255 / 0.08);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.12);
  color: #ececef;
}
.night .sub :deep(svg) {
  fill: #ff9646;
}
.night .rule {
  background: rgb(255 150 70 / 0.5);
}

.theatre .band {
  display: none;
}
/* The letters rise as the curtain comes to. */
.theatre .letters i {
  animation-delay: calc(220ms + var(--n) * 22ms);
}
.theatre .sub {
  animation-delay: 300ms;
}
/* Under the circus look (outside an Aulos pool draw): the lettering in rose gold on the curtain. */
:root[data-brand="circus"] .bands:not(.night) .letters {
  text-shadow: none;
  filter: drop-shadow(0 3px 0 rgb(30 2 8 / 0.45));
}
:root[data-brand="circus"] .bands:not(.night) .letters i {
  padding: 0.04em 0;
  background: var(--rose-gold);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  color: transparent;
}
:root[data-brand="circus"] .bands:not(.night) .sub {
  background: rgb(30 2 8 / 0.34);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--rose-gold-edge) 55%, transparent);
  color: var(--rose-gold-ink);
}
:root[data-brand="circus"] .bands:not(.night) .sub :deep(svg) {
  fill: var(--rose-gold-edge);
}
:root[data-brand="circus"] .bands:not(.night) .rule {
  background: color-mix(in srgb, var(--rose-gold-edge) 60%, transparent);
}

@keyframes gleam-sweep {
  from { background-position: 140% 0; opacity: 0.3; }
  35% { opacity: 1; }
  to { background-position: -45% 0; opacity: 0.85; }
}
@keyframes letter-rise {
  0% { opacity: 0; transform: translateY(58%) scaleY(1.26); }
  100% { opacity: 1; transform: none; }
}
@keyframes label-in {
  from { opacity: 0; transform: translateY(8px) scale(0.96); }
  to { opacity: 1; transform: none; }
}
</style>
