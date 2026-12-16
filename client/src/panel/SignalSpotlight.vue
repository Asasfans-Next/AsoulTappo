<script setup lang="ts">
// The launch spotlight of a series that takes the panel over (stores/spotlight.ts `signal`: Aulos). It waits for the
// update reward and for the series' pool to run, then comes up as the ordinary new-skins dialog, only larger, its skins
// as shadows. Whatever is pressed on it (its later key turns into go-and-see under the pointer, its close key goes) lets
// the signal in: the dialog breaks up and goes dark, its title garbles into AULOS, a line asks to let the panel be taken
// over, with two keys that both allow it. Allowing switches the panel off like an old screen (ground.cut), and it comes
// back on the pool's film (BannerStage.vue).
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { characterColor, memberOf, skinTitle } from "../manifest";
import { poolFor } from "../resonance";
import { panelQueue, rewardKnown } from "../stores/guide";
import { readSpotlight, signalUp, spotlight, spotlightUnread } from "../stores/spotlight";
import { reducedMotion } from "../stores/theme";
import { ground, stageCue, ui } from "../stores/ui";
import { noticeBoardShown, updateDialogOpen } from "../stores/update";
import { takeFocus, trapTab } from "../ui/focus";
import Icon from "../ui/Icon.vue";
import SkinArt from "./SkinArt.vue";
import { garbleFrames } from "./signalText";

/** How long its turn has to hold before it comes up: the update reward's dialog decides in that time. */
const SETTLE_MS = 800;
/** Each frame of garbled lettering is held this long. */
const GARBLE_MS = 55;
/** When each part of the takeover comes, from the first press (ms). */
const TAKE = { dark: 180, title: 60, detect: 160, seize: 1050, second: 1300, names: 1650, ask: 2350 } as const;
/** How long the panel takes to switch off, the least it stays dark, and the most it waits there for the film. */
const CUT = { off: 720, dark: 400, wait: 2600 } as const;
/** The bar of the takeover, in held steps: how far it is (0 to 1) from when (ms after it starts). */
const SEIZE_STEPS: readonly (readonly [number, number])[] = [[0, 0], [120, 0.12], [260, 0.13], [420, 0.41], [560, 0.42],
  [760, 0.77], [980, 0.99], [1200, 1]];
const TILTS = [-3, 2.2, -1.4];

const pool = computed(() => (spotlight?.signal ? spotlight.skins.map((n) => poolFor(`char:${n}`)).find(Boolean) ?? "" : ""));
const due = computed(() => !!spotlight?.signal && spotlightUnread.value && !updateDialogOpen.value && !noticeBoardShown.value
  && rewardKnown.value && !panelQueue.reward && !panelQueue.reveal && !panelQueue.firstMonth && !!pool.value);

/** ask: the ordinary dialog; take: the signal breaking in; allow: asking to be let in; off, black: the panel dark. */
const phase = ref<"" | "ask" | "take" | "allow" | "off" | "black">("");
const title = ref("新皮肤");
const line = ref("三位成员换了新装扮");
const later = ref("稍后再说");
const names = ref<string[]>([]);
/** The close key has gone; the keys of the ordinary dialog have gone. */
const closeGone = ref(false);
const keysGone = ref(false);
/** The dialog has gone dark; the shadows are lit in the title's fire; a burst of breaking up (bumped to replay). */
const dark = ref(false);
const lit = ref(false);
const burst = ref(0);
const jolting = ref(false);
const seize = ref(-1);
const sheet = ref<HTMLElement>();
const allowKey = ref<HTMLButtonElement>();

let timers: number[] = [];
let settle = 0;
let release: (() => void) | undefined;
/** Stops waiting for the pool's film after the black (goDark): when the panel lights up, or this view goes. */
let stopWaiting: (() => void) | undefined;
const at = (ms: number, fn: () => void) => { timers.push(window.setTimeout(fn, ms)); };
function clearTimers() {
  for (const t of timers) window.clearTimeout(t);
  timers = [];
}

/** Garbles `from` into `to`, a frame at a time from `ms`, handing each frame to `set`. */
function garbleTo(set: (text: string) => void, from: string, to: string, ms: number, steps = 8) {
  if (reducedMotion.value) return at(ms, () => set(to));
  garbleFrames(from, to, steps).forEach((f, i) => at(ms + i * GARBLE_MS, () => set(f)));
}
const setTitle = (t: string) => (title.value = t);
const setLine = (t: string) => (line.value = t);
function quake() {
  if (reducedMotion.value) return;
  ground.quake = "";
  void nextTick(() => {
    ground.quake = "small";
    at(420, () => { if (ground.quake === "small") ground.quake = ""; });
  });
}
/** A burst of breaking up: bars across the sheet, the sheet jolting, the panel too. */
function hit() {
  burst.value += 1;
  jolting.value = false;
  void nextTick(() => {
    jolting.value = true;
    at(420, () => (jolting.value = false));
  });
  quake();
}

watch(due, (ok) => {
  window.clearTimeout(settle);
  if (ok && !phase.value) settle = window.setTimeout(() => { if (due.value && !phase.value) open(); }, SETTLE_MS);
}, { immediate: true });

function open() {
  const skins = spotlight?.skins ?? [];
  names.value = skins.map(() => "？？？");
  phase.value = "ask";
  signalUp.value = true;
  window.addEventListener("keydown", onKey, true);
  void nextTick(() => { release = takeFocus(sheet.value); });
}

/** The later key turns into another go-and-see under the pointer, and the close key goes. */
function tempt() {
  if (phase.value !== "ask" || later.value !== "稍后再说") return;
  garbleTo((t) => (later.value = t), later.value, "去看看", 0, 6);
  closeGone.value = true;
}

/** Any press on the ordinary dialog lets the signal in. */
function take() {
  if (phase.value !== "ask") return;
  phase.value = "take";
  closeGone.value = keysGone.value = true;
  hit();
  at(TAKE.dark, () => (dark.value = true));
  garbleTo(setTitle, title.value, "AULOS", TAKE.title, 12);
  garbleTo(setLine, line.value, "检测到外部信号", TAKE.detect, 9);
  at(TAKE.detect + 300, () => (lit.value = true));
  at(TAKE.seize, () => {
    for (const [ms, v] of SEIZE_STEPS) at(ms, () => (seize.value = v));
  });
  garbleTo(setLine, "检测到外部信号", "正在接管面板", TAKE.seize, 7);
  at(TAKE.second, hit);
  const skins = spotlight?.skins ?? [];
  skins.forEach((name, i) => {
    const set = (t: string) => (names.value = names.value.map((n, j) => (j === i ? t : n)));
    garbleTo(set, "？？？", skinTitle(name), TAKE.names + i * 90, 8);
  });
  garbleTo(setLine, "正在接管面板", "是否允许接管？", TAKE.ask, 8);
  at(TAKE.ask + 8 * GARBLE_MS, () => {
    phase.value = "allow";
    hit();
    void nextTick(() => allowKey.value?.focus());
  });
}

/** Allowed: the panel switches off, and comes back on the pool's film. */
function allow() {
  if (phase.value !== "allow") return;
  phase.value = "off";
  window.removeEventListener("keydown", onKey, true);
  release?.();
  release = undefined;
  ground.quake = "";
  ground.cut = "off";
  at(reducedMotion.value ? 0 : CUT.off, goDark);
}
function goDark() {
  phase.value = "black";
  ground.cut = "black";
  readSpotlight();
  ui.pool = pool.value;
  ui.page = "resonance";
  stageCue.value += 1;
  const since = performance.now();
  stopWaiting = watch(() => ground.film, (up) => {
    if (up && performance.now() - since >= CUT.dark) done();
    else if (up) at(CUT.dark - (performance.now() - since), done);
  }, { immediate: true });
  at(CUT.wait, done);
  function done() {
    stopWaiting?.();
    stopWaiting = undefined;
    lightUp();
  }
}
/** The panel back on: on the film where it plays, else on the pool. */
function lightUp() {
  if (!phase.value) return;
  clearTimers();
  phase.value = "";
  if (ground.cut) ground.cut = "";
  signalUp.value = false;
}

function onKey(e: KeyboardEvent) {
  if (e.key === "Tab" && sheet.value) {
    trapTab(sheet.value, e);
    return;
  }
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (phase.value === "ask") take();
  else if (phase.value === "allow") allow();
}

onBeforeUnmount(() => {
  window.clearTimeout(settle);
  clearTimers();
  // A film that comes later is another view's: this one no longer lights the panel up on it.
  stopWaiting?.();
  stopWaiting = undefined;
  phase.value = "";
  window.removeEventListener("keydown", onKey, true);
  release?.();
  if (ground.cut) ground.cut = "";
  // Its jolt's own timer is gone with the rest.
  if (ground.quake === "small") ground.quake = "";
  signalUp.value = false;
});

const seizeShown = computed(() => seize.value >= 0);
</script>

<template>
  <Teleport v-if="spotlight?.signal" defer to=".panel-overlay">
    <div
      v-if="phase && phase !== 'black'" class="backdrop" :class="{ dark, calm: reducedMotion }" data-overlay
      @click.self="take"
    >
      <div
        ref="sheet" class="sheet" :class="{ dark, lit, jolting, calm: reducedMotion }" role="dialog" aria-modal="true" :aria-label="title"
        tabindex="-1"
      >
        <i v-if="burst" :key="burst" class="burst" aria-hidden="true"></i>
        <i class="scan" aria-hidden="true"></i>
        <div class="head">
          <h3 class="title" :class="{ taken: title === 'AULOS' }">{{ title }}</h3>
          <span v-if="!dark" class="ui-tag gold">新皮肤</span>
          <button
            v-if="phase === 'ask'" type="button" class="x ui-btn ghost" :class="{ gone: closeGone }" aria-label="关闭"
            @click="take"
          >
            <Icon name="close" :size="16" />
          </button>
        </div>
        <ul class="lineup">
          <li v-for="(name, i) in spotlight.skins" :key="name" :style="{ '--tilt': `${TILTS[i % TILTS.length]}deg`, '--i': i }">
            <SkinArt :name="name" owned />
            <b>{{ names[i] }}</b>
            <small><i :style="{ background: characterColor(name) }" aria-hidden="true"></i>{{ memberOf(name) }}</small>
          </li>
        </ul>
        <p class="line">{{ line }}</p>
        <div v-if="seizeShown" class="seize" aria-hidden="true"><i :style="{ width: `${seize * 100}%` }"></i></div>
        <div class="acts">
          <template v-if="phase === 'ask' || phase === 'take'">
            <button type="button" class="ui-btn ghost" :class="{ gone: keysGone }" @pointerenter="tempt" @focus="tempt" @click="take">
              {{ later }}
            </button>
            <button type="button" class="ui-btn primary" :class="{ gone: keysGone }" @click="take">
              <Icon name="spark" :size="15" />去看看
            </button>
          </template>
          <template v-else-if="phase === 'allow' || phase === 'off'">
            <button ref="allowKey" type="button" class="ui-btn allow" @click="allow">允许</button>
            <button type="button" class="ui-btn allow" @click="allow">允许</button>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  overflow: hidden;
  background: rgba(var(--shadow-rgb), 0.4);
  animation: fade var(--dur-fast) var(--ease-out);
  transition: background 120ms steps(2, end);
}
.backdrop.dark {
  background: rgb(0 0 0 / 0.78);
}
/* The ordinary new-skins dialog, larger: white paper, the title in its header row, a quiet close key. */
.sheet {
  --line: var(--ink);
  --line-2: var(--ink-2);
  position: relative;
  outline: none;
  width: min(760px, 100%);
  max-height: 100%;
  overflow: hidden;
  box-sizing: border-box;
  padding: 0 28px 24px;
  background: var(--surface);
  --paper: 1;
  border-radius: 22px;
  color: var(--line);
  box-shadow: 0 2px 4px rgba(var(--shadow-rgb), 0.08), 0 24px 48px -20px rgba(var(--shadow-rgb), 0.45);
  animation: slide var(--dur-slow) var(--ease-out);
}
/* Taken over: the stage's black, lettered in silver, edged in the title's fire. */
.sheet.dark {
  --line: #ececef;
  --line-2: #9c9ba4;
  background: #0b0b0d;
  box-shadow: 0 0 0 1px rgb(255 150 70 / 0.35), 0 0 60px -10px rgb(255 120 40 / 0.45), 0 30px 60px -20px #000;
}
.head {
  position: relative;
  z-index: 2;
  height: 60px;
  display: flex;
  align-items: center;
  gap: 12px;
}
.title {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  font: 800 22px/1.2 var(--font);
  color: var(--line);
}
.dark .title {
  text-shadow: -2px 0 rgb(64 236 255 / 0.7), 2px 0 rgb(255 52 196 / 0.7);
}
.title.taken {
  font: 900 30px/1 var(--font-latin);
  letter-spacing: 0.06em;
  background: linear-gradient(180deg, #fff, #ffd2ae 55%, #ff9646);
  --paper: 0;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  text-shadow: none;
  filter: drop-shadow(0 0 10px rgb(255 120 40 / 0.6));
}
.x {
  flex: none;
  width: 32px;
  height: 32px;
  margin-left: auto;
  padding: 0;
}
.lineup {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 22px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.lineup li {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  animation: deal var(--dur-slow) var(--ease-out) both;
  animation-delay: calc(var(--i) * 90ms + 120ms);
}
.lineup li :deep(.skin-art) {
  transform: rotate(var(--tilt));
  transition: background 120ms steps(2, end);
}
.lineup li :deep(.edition) {
  display: none;
}
/* Shadows: who they are is not told until the signal is in. */
.lineup li :deep(.figure) {
  filter: brightness(0) opacity(0.82);
}
.dark .lineup li :deep(.skin-art) {
  background: #141417;
}
/* On the Aulos look's graphite the shadows need a lighter slot to stand out, until the signal takes the sheet dark. */
:root[data-theme="aulos"] .sheet:not(.dark) .lineup li :deep(.skin-art) {
  background: var(--c-300);
}
:root[data-theme="circus"] .sheet:not(.dark) {
  box-shadow:
    inset 0 0 0 1px var(--rose-gold-edge),
    0 2px 4px rgba(var(--c-900-rgb), 0.1),
    0 24px 48px -20px rgba(var(--c-900-rgb), 0.42);
}
.lit .lineup li :deep(.figure) {
  filter: brightness(0) drop-shadow(0 0 1px #ff9646) drop-shadow(0 0 1px #ff9646) drop-shadow(0 0 10px rgb(255 120 40 / 0.6));
  animation: flicker 1.1s steps(1, end) infinite;
}
.lineup b {
  margin-top: 8px;
  font-size: var(--fs-strong);
  font-weight: 800;
  white-space: nowrap;
  overflow: hidden;
}
.lineup small {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--line-2);
  font-size: var(--fs-label);
}
.lineup small i {
  width: 3px;
  height: 10px;
}
.line {
  position: relative;
  z-index: 2;
  margin: 22px 0 0;
  font: 800 var(--fs-strong)/1.4 var(--font);
  color: var(--line);
  white-space: nowrap;
  overflow: hidden;
}
.dark .line {
  text-shadow: -1.5px 0 rgb(64 236 255 / 0.6), 1.5px 0 rgb(255 52 196 / 0.6);
}
.seize {
  position: relative;
  z-index: 2;
  height: 4px;
  margin-top: 12px;
  border-radius: 2px;
  background: rgb(255 255 255 / 0.1);
  overflow: hidden;
}
.seize i {
  display: block;
  height: 100%;
  background: linear-gradient(90deg, #ff7a2a, #ffd08a);
  box-shadow: 0 0 10px rgb(255 140 60 / 0.8);
}
.acts {
  position: relative;
  z-index: 2;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  min-height: 40px;
  margin-top: 22px;
}
.acts .ui-btn {
  min-width: 108px;
}
/* Both keys allow it, in the title's fire. */
.acts .allow {
  --key-top: #ffb05e;
  --key-bottom: #ff7a2a;
  --key-lip: #a8481a;
  color: #1a0d06;
  animation: flicker-in 260ms steps(1, end) both;
}
.acts .allow:hover:not(:disabled) {
  --key-top: #ffc27e;
  --key-bottom: #ff8a3e;
}
/* Gone: a key or the close key jolts aside and drops out. */
.gone {
  pointer-events: none;
  animation: gone 240ms steps(1, end) forwards;
}
/* Scan lines over the dark, and a burst of breaking up: the sheet jolting, its colours wrong, bars of it inverted. */
.scan {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  opacity: 0;
  background: repeating-linear-gradient(180deg, rgb(0 0 0 / 0.35) 0 1px, transparent 1px 3px);
}
.dark .scan {
  opacity: 1;
  animation: scan-roll 2.4s linear infinite;
}
.burst {
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
  opacity: 0;
  background:
    linear-gradient(180deg, transparent 18%, #fff 18%, #fff 21%, transparent 21%, transparent 47%, rgb(64 236 255) 47%,
      rgb(64 236 255) 52%, transparent 52%, transparent 71%, #fff 71%, #fff 72.5%, transparent 72.5%,
      transparent 86%, rgb(255 52 196) 86%, rgb(255 52 196) 90%, transparent 90%);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  mix-blend-mode: difference;
  animation: burst-bars 420ms steps(1, end) both;
}
.sheet.jolting {
  animation: jolt 420ms steps(1, end);
}
.calm .burst,
.calm .scan,
.calm.sheet,
.calm .lineup li,
.calm .gone,
.calm .allow,
.calm .lineup li :deep(.figure) {
  animation: none;
}
@keyframes fade {
  from { opacity: 0; }
}
@keyframes slide {
  from { opacity: 0; transform: translateY(16px) scale(0.98); }
}
@keyframes deal {
  from { opacity: 0; transform: translateY(18px); }
}
@keyframes gone {
  0% { translate: 0 0; opacity: 1; }
  30% { translate: 6px 0; filter: invert(1); }
  60% { translate: -10px 2px; opacity: 0.6; filter: hue-rotate(160deg); }
  100% { translate: 0 0; opacity: 0; }
}
@keyframes flicker {
  0%, 100% { opacity: 1; }
  12% { opacity: 0.4; }
  16% { opacity: 1; }
  58% { opacity: 0.7; }
  61% { opacity: 1; }
}
@keyframes flicker-in {
  0% { opacity: 0; }
  30% { opacity: 1; filter: invert(1); }
  55% { opacity: 0.3; }
  100% { opacity: 1; filter: none; }
}
@keyframes scan-roll {
  from { background-position: 0 0; }
  to { background-position: 0 24px; }
}
@keyframes burst-bars {
  0% { opacity: 1; translate: -14px 0; }
  20% { opacity: 0; }
  40% { opacity: 1; translate: 22px 0; }
  60% { opacity: 0; }
  75% { opacity: 1; translate: -6px 0; }
  100% { opacity: 0; translate: 0 0; }
}
@keyframes jolt {
  0% { translate: -8px 2px; filter: hue-rotate(90deg) saturate(2); }
  20% { translate: 6px -1px; filter: invert(1); }
  40% { translate: -3px 0; filter: none; }
  60% { translate: 2px 0; filter: contrast(1.6) brightness(1.3); }
  100% { translate: 0 0; filter: none; }
}
</style>
