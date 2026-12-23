<script lang="ts">
// Shared timestamp across stage transitions (<Transition mode="out-in"> swaps PoolStage and BannerStage),
// so keyboard ArrowLeft/ArrowRight switching restores focus onto the newly mounted active tab seamlessly.
let keySwitchAt = 0;
</script>

<script setup lang="ts">
// The pools to draw from, where a stage's eyebrow sits: the standing pool first, then each limited pool. Small tab keys
// with the pools' names alone, so four keep to one row, and five once their sides are drawn in to what the row leaves
// (poolKeyFit.ts): the picked one is latched in coral, a limited one wears the pearl lip of its material, and what is
// left of a limited pool shows on its stage (BannerStage.vue).
// On a series' key visual they are clear keys of its dark and the picked one is white (`.on-poster` in ui/tokens.css);
// on a series' stage night (Aulos') the picked one is a black key latched down on a lip of the title's fire.
// The key of a pool haunted by its series' signal (`signal`, Aulos') breaks up now and then, as the series' title does:
// its name splits into cyan and magenta, and torn bands of the other world show through the key, the black key on fire
// over a white one, a white key over the picked black one, whose fire flickers as a failing neon.
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { reducedMotion } from "../stores/theme";
import { poolKeyPad, poolKeysWidth } from "./poolKeyFit";

const props = defineProps<{
  /** `left` (what is left of it) marks a limited pool; `fresh` marks a pool with something new on sale; `signal` a
   *  pool haunted by its series' signal. */
  pools: { id: string; name: string; left?: string; fresh?: boolean; signal?: boolean }[];
  modelValue: string;
  disabled?: boolean;
  /** What they stand on: the page's paper, a series' key visual, or a series' stage night. */
  ground?: "paper" | "poster" | "night";
}>();
const emit = defineEmits<{
  "update:modelValue": [id: string];
  /** The pointer is on a pool that is not on show. */
  near: [id: string];
}>();

const root = ref<HTMLElement>();

function focusActive() {
  root.value?.querySelector<HTMLButtonElement>(".pool-tab.on")?.focus({ preventScroll: true });
}

function onKey(e: KeyboardEvent) {
  const n = props.pools.length;
  if (props.disabled || n < 2) return;
  const cur = Math.max(0, props.pools.findIndex((p) => p.id === props.modelValue));
  let next = -1;
  if (e.key === "ArrowRight") next = (cur + 1) % n;
  else if (e.key === "ArrowLeft") next = (cur - 1 + n) % n;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = n - 1;
  if (next < 0) return;
  e.preventDefault();
  const target = props.pools[next]!;
  if (target.id === props.modelValue) {
    focusActive();
    return;
  }
  keySwitchAt = performance.now();
  emit("update:modelValue", target.id);
}

watch(() => props.modelValue, () => {
  if (performance.now() - keySwitchAt < 800) void nextTick(focusActive);
});

onMounted(() => {
  if (performance.now() - keySwitchAt < 800) focusActive();
});

/** The keys' side padding while they are drawn in to keep to one row (poolKeyFit.ts). */
const pad = ref<number | null>(null);
/** The row's own width, the same whatever the keys are drawn in to: else drawing them in would narrow the room they fit. */
const natural = ref<number | null>(null);
let sizes: ResizeObserver | null = null;

/** The width as laid out: a transform on the way (a stage's entrance) is not in it. */
const laidOut = (el: Element) => parseFloat(getComputedStyle(el).width) || 0;

async function fit() {
  const el = root.value;
  if (!el) return;
  const names = [...el.querySelectorAll(".pool-tab > .name")].map(laidOut);
  if (!names.every((w) => w > 0)) return;
  natural.value = poolKeysWidth(names);
  await nextTick();
  if (root.value === el) pad.value = poolKeyPad(laidOut(el), names);
}

/** Fitted again when the row's room or a name's width changes (a font come in, a pool come or gone). */
function watchSizes() {
  sizes?.disconnect();
  const el = root.value;
  if (!el || typeof ResizeObserver === "undefined") return;
  sizes = new ResizeObserver(fit);
  sizes.observe(el);
  for (const n of el.querySelectorAll(".pool-tab > .name")) sizes.observe(n);
}

onMounted(watchSizes);
watch(() => props.pools.map((p) => `${p.id} ${p.name}`).join("\n"), watchSizes, { flush: "post" });
onBeforeUnmount(() => sizes?.disconnect());
</script>

<template>
  <div
    ref="root" class="pool-tabs" :class="{ calm: reducedMotion, tight: pad !== null }" :style="{ width: natural !== null ? `${natural}px` : undefined, '--key-pad': pad !== null ? `${pad}px` : undefined }"
    role="tablist" aria-label="卡池" @keydown="onKey"
  >
    <button
      v-for="p in pools" :key="p.id" type="button" role="tab"
      class="pool-tab ui-tab small"
      :class="{ on: p.id === modelValue, limited: !!p.left, signal: p.signal, 'on-poster': ground === 'poster' || ground === 'night', 'on-night': ground === 'night' }"
      :aria-selected="p.id === modelValue"
      :tabindex="p.id === modelValue ? 0 : -1"
      :disabled="disabled"
      @pointerenter="p.id !== modelValue && emit('near', p.id)"
      @click="p.id !== modelValue && emit('update:modelValue', p.id)"
    >
      <span class="name">{{ p.name }}</span>
      <template v-if="p.signal">
        <i class="ghost cy" aria-hidden="true">{{ p.name }}</i>
        <i class="ghost mg" aria-hidden="true">{{ p.name }}</i>
        <i class="rift" aria-hidden="true">{{ p.name }}</i>
      </template>
      <i v-if="p.fresh && p.id !== modelValue" class="fresh">NEW</i>
    </button>
  </div>
</template>

<style scoped>
.pool-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-width: 100%;
  margin-bottom: 7px;
}
/* The tab key at its small size (.ui-tab.small in ui/tokens.css); its lip plate keeps a pearl gradient's corners. */
.pool-tab {
  margin-bottom: 3px;
}
/* Too many for one row as they are: the gap closes (TIGHT_GAP in poolKeyFit.ts) and the keys' sides draw in. */
.pool-tabs.tight {
  column-gap: 6px;
}
.pool-tabs.tight .pool-tab {
  padding-inline: var(--key-pad);
}
/* A limited pool: the pearl sheen drifts along its rounded lip, and fills the face once latched. */
.pool-tab.limited:not(.on):not(:disabled) {
  --face: linear-gradient(180deg, #fff 36%, color-mix(in srgb, var(--holo-lilac) 14%, #fff));
  --paper: 0;
  --lip: var(--grad-pearl);
  color: var(--night-ink);
}
.pool-tab.limited:not(.on):not(:disabled)::before {
  background-size: 220% 100%;
  animation: pearl-lip 7s var(--ease-in-out) infinite alternate;
}
.calm .pool-tab.limited::before {
  animation: none;
}
/* On a key visual a limited pool's key is as clear as the others. */
.pool-tab.limited.on-poster:not(.on):not(:disabled) {
  --face: var(--poster-face);
  --lip: var(--poster-lip);
  color: #fff;
}
.pool-tab.limited.on {
  --face: linear-gradient(115deg, color-mix(in srgb, var(--holo-pink) 62%, #fff), color-mix(in srgb, var(--holo-lilac) 72%, #fff) 44%,
    color-mix(in srgb, var(--holo-mint) 62%, #fff) 78%, color-mix(in srgb, var(--holo-cream) 74%, #fff));
  --paper: 0;
  --face-inset: inset 0 1px 0 rgba(255, 255, 255, 0.68);
  --lip: var(--pearl);
  color: var(--ink);
}
/* On a stage's night the picked key is black, latched down on a lip of the title's fire. */
.pool-tab.on-night.on,
.pool-tab.limited.on-night.on {
  --face: linear-gradient(180deg, #202024, #0c0c0d);
  --face-inset: inset 0 1px 0 rgb(255 255 255 / 0.14), inset 0 0 0 1px rgb(255 255 255 / 0.06);
  --lip: #c4642c;
  --lip-shadow: 0 2px 8px -2px rgb(255 150 70 / 0.45);
  color: #fff;
  text-shadow: none;
}
/* The signal: a burst every --signal-ms, each frame held 70ms (as the title's jitter, panel/titleJitter.ts). The name is
 * over its ghosts, the rift over both; out of a burst only the name shows. */
.signal {
  --signal-ms: 7000ms;
  --rift-face: linear-gradient(180deg, #202024, #0c0c0d);
  --rift-ink: #ff9646;
  --rift-glow: 0 0 6px rgb(255 150 70 / 0.7);
  --ghost-cy: #00b4d8;
  --ghost-mg: #e8218f;
}
/* Out of the pool, a warm glow under its key. */
.signal:not(.on):not(:disabled) {
  --lip-shadow: 0 4px 9px -3px rgb(255 120 40 / 0.4);
}
.signal.on {
  --rift-face: linear-gradient(180deg, var(--key-white), var(--key-white-shade));
  --rift-ink: var(--ink);
  --rift-glow: none;
  --ghost-cy: #40ecff;
  --ghost-mg: #ff34c4;
}
.signal .name {
  position: relative;
  z-index: 1;
}
.signal .ghost,
.signal .rift {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: inherit;
  font-style: normal;
  pointer-events: none;
  opacity: 0;
}
.signal .ghost.cy {
  color: var(--ghost-cy);
}
.signal .ghost.mg {
  color: var(--ghost-mg);
}
.signal .rift {
  z-index: 2;
  background: var(--rift-face);
  color: var(--rift-ink);
  text-shadow: var(--rift-glow);
}
.signal .name {
  animation: signal-name var(--signal-ms) steps(1, end) infinite;
}
.signal .ghost.cy {
  animation: signal-cy var(--signal-ms) steps(1, end) infinite;
}
.signal .ghost.mg {
  animation: signal-mg var(--signal-ms) steps(1, end) infinite;
}
.signal .rift {
  animation: signal-rift var(--signal-ms) steps(1, end) infinite;
}
/* Picked, its lip's fire fails and catches again. */
.signal.on-night.on::before {
  animation: signal-lip var(--signal-ms) steps(1, end) infinite;
}
.calm .signal .name,
.calm .signal .ghost,
.calm .signal .rift,
.calm .signal::before {
  animation: none;
}
@keyframes signal-name {
  0%, 82% { translate: 0 0; }
  83% { translate: 2px 0; }
  84% { translate: -2px 1px; }
  85%, 90% { translate: 0 0; }
  91% { translate: 1px 0; }
  92%, 100% { translate: 0 0; }
}
@keyframes signal-cy {
  0%, 82% { opacity: 0; translate: 0 0; }
  83% { opacity: 0.95; translate: -3px 0; }
  84% { opacity: 0.95; translate: -2px 1px; }
  85% { opacity: 0.8; translate: -1px 0; }
  86%, 90% { opacity: 0; translate: 0 0; }
  91% { opacity: 0.9; translate: -2px 0; }
  92%, 100% { opacity: 0; translate: 0 0; }
}
@keyframes signal-mg {
  0%, 82% { opacity: 0; translate: 0 0; }
  83% { opacity: 0.95; translate: 3px 0; }
  84% { opacity: 0.95; translate: 2px -1px; }
  85% { opacity: 0.8; translate: 1px 0; }
  86%, 90% { opacity: 0; translate: 0 0; }
  91% { opacity: 0.9; translate: 2px 0; }
  92%, 100% { opacity: 0; translate: 0 0; }
}
@keyframes signal-rift {
  0%, 83% { opacity: 0; clip-path: inset(0); translate: 0 0; }
  84% { opacity: 1; clip-path: inset(0 0 52% 0); translate: 4px 0; }
  85% { opacity: 1; clip-path: inset(58% 0 0 0); translate: -5px 0; }
  86%, 91% { opacity: 0; clip-path: inset(0); translate: 0 0; }
  92% { opacity: 1; clip-path: inset(0); translate: 0 0; }
  93% { opacity: 1; clip-path: inset(30% 0 34% 0); translate: 3px 0; }
  94%, 100% { opacity: 0; clip-path: inset(0); translate: 0 0; }
}
@keyframes signal-lip {
  0%, 81% { opacity: 1; }
  82% { opacity: 0.35; }
  83% { opacity: 1; }
  86% { opacity: 0.2; }
  87%, 92% { opacity: 1; }
  93% { opacity: 0.4; }
  94%, 100% { opacity: 1; }
}
.fresh {
  position: absolute;
  right: -7px;
  top: -8px;
  z-index: 1;
  padding: 2px 5px;
  border-radius: 5px;
  background: var(--c-700);
  --paper: 0;
  color: #fff;
  font: 800 10px/1.1 var(--font-latin);
  font-style: normal;
  letter-spacing: 0.04em;
}
@keyframes pearl-lip {
  from { background-position: 0% 50%; }
  to { background-position: 100% 50%; }
}
</style>
