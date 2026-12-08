<script setup lang="ts">
// The two sides of an event on the official photocards' page (官周), as index tabs tucked in along the page's left edge:
// its box of photocards and its signed poster, in the colour of its box, each with how much of it the save holds as a
// gauge down its edge. The side on show is pulled out. They stay where they are whichever side is on show, so going
// between the two moves nothing; the events themselves are picked by the title (EventPicker.vue).
import { computed } from "vue";
import { decodeBits, getPoster, pieceCount } from "../../posters";
import { photoItems } from "../../photocards";
import { seriesArt } from "../../photo/art";
import { photoView } from "../../stores/photocards";
import { posterState } from "../../stores/posters";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import type { EventSide } from "./shop";

const props = defineProps<{
  series: string;
  poster: string;
  side: EventSide;
  disabled?: boolean;
}>();
const emit = defineEmits<{ pick: [side: EventSide] }>();

const css = (c: readonly number[]) => c.map((v) => Math.round(v * 255)).join(" ");
/** Relative luminance of a colour 0 to 1 per channel. */
const lum = (c: readonly number[]) => c.map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i]!, 0);
/** Past this the tab is lettered in its own dark rather than in white. */
const LIGHT = 0.32;

const board = computed(() => seriesArt(props.series)?.look.box ?? [0.98, 0.59, 0.43]);
const staged = computed(() => !!seriesArt(props.series)?.stage);
const cards = computed(() => {
  const items = photoItems(props.series), owned = photoView(props.series).owned;
  return { got: items.filter((i) => owned.has(i.id)).length, of: items.length };
});
const pieces = computed(() => {
  const p = getPoster(props.poster);
  if (!p) return { got: 0, of: 0 };
  const n = pieceCount(p), save = posterState.value?.[props.poster];
  return { got: save ? save.have ?? decodeBits(save.bits, n).reduce((a, b) => a + b, 0) : 0, of: n };
});
const tabs = computed(() => [
  { id: "box" as const, label: "小卡", icon: "card", ...cards.value },
  { id: "poster" as const, label: "海报", icon: "grid", ...pieces.value },
].map((t) => ({ ...t, fill: t.of ? t.got / t.of : 0 })));

function onKey(e: KeyboardEvent): void {
  const to = e.key === "ArrowDown" || e.key === "End" ? "poster" : e.key === "ArrowUp" || e.key === "Home" ? "box" : null;
  if (!to || props.disabled) return;
  e.preventDefault();
  if (to !== props.side) emit("pick", to);
  requestAnimationFrame(() => (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(".tab.on")?.focus());
}
</script>

<template>
  <div
    class="side-rack" :class="{ calm: reducedMotion, staged, light: lum(board) > LIGHT }" :style="{ '--board': css(board) }"
    role="tablist" aria-label="小卡和海报" aria-orientation="vertical" @keydown="onKey"
  >
    <button
      v-for="t in tabs" :key="t.id" type="button" role="tab" class="tab" :class="{ on: t.id === side, done: t.of > 0 && t.got === t.of }"
      :aria-selected="t.id === side" :aria-label="`${t.label} ${t.got}/${t.of}`" :tabindex="t.id === side ? 0 : -1"
      :disabled="disabled && t.id !== side" :title="`${t.label} ${t.got}/${t.of}`" @click="t.id !== side && emit('pick', t.id)"
    >
      <span class="stub"><Icon :name="t.icon" :size="15" /></span>
      <span class="name">{{ t.label }}</span>
      <span class="gauge" aria-hidden="true"><i :style="{ height: `${t.fill * 100}%` }"></i></span>
    </button>
  </div>
</template>

<style scoped>
.side-rack {
  --ink: #fff;
  position: absolute;
  z-index: 3;
  left: 0;
  top: 50%;
  translate: 0 -54%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  pointer-events: none;
}
.side-rack.light {
  --ink: color-mix(in oklab, rgb(var(--board)) 22%, #1b1030);
}
/* A tab stands out of the page's edge by this much while tucked in, and by all of it when pulled out. */
.tab {
  --tucked: -12px;
  pointer-events: auto;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 36px;
  padding: 0 0 12px;
  border: 0;
  border-radius: 0 9px 9px 0;
  background:
    linear-gradient(90deg, transparent 60%, rgb(255 255 255 / 0.16)),
    linear-gradient(180deg, color-mix(in oklab, rgb(var(--board)) 86%, #fff), rgb(var(--board)));
  box-shadow: inset -1px 0 0 rgb(255 255 255 / 0.3), inset 0 1px 0 rgb(255 255 255 / 0.3), inset 0 -1px 0 rgb(0 0 0 / 0.06);
  color: var(--ink);
  font: inherit;
  cursor: pointer;
  transform: translateX(var(--tucked));
  opacity: 0.8;
  filter: drop-shadow(0 3px 5px rgb(var(--shadow-rgb) / 0.18));
  transition: transform var(--dur-base) var(--ease-spring), opacity var(--dur-base), filter var(--dur-base);
}
.tab:hover:not(:disabled):not(.on) {
  transform: translateX(calc(var(--tucked) + 4px));
  filter: drop-shadow(0 3px 5px rgb(var(--shadow-rgb) / 0.18)) brightness(1.06);
}
.tab.on {
  transform: none;
  opacity: 1;
  cursor: default;
  filter: drop-shadow(0 4px 9px rgb(var(--shadow-rgb) / 0.26)) drop-shadow(0 0 8px rgb(var(--board) / 0.55));
}
.tab:disabled:not(.on) {
  opacity: 0.45;
  cursor: default;
}
.tab:focus-visible {
  outline: 2px solid var(--focus, var(--c-500));
  outline-offset: 2px;
}
.staged .tab {
  filter: drop-shadow(0 3px 8px rgb(0 0 0 / 0.35));
}
.staged .tab.on {
  filter: drop-shadow(0 4px 12px rgb(0 0 0 / 0.4)) drop-shadow(0 0 10px rgb(var(--board) / 0.6));
}
.stub {
  display: grid;
  place-items: center;
  width: 100%;
  height: 34px;
  border-bottom: 1.5px dashed color-mix(in srgb, var(--ink) 45%, transparent);
  opacity: 0.9;
}
.name {
  padding: 8px 0 6px;
  writing-mode: vertical-rl;
  font: 800 14px/1 var(--font);
  letter-spacing: 0.22em;
  white-space: nowrap;
}
/* How much of the side the save holds, filling up from the tab's foot; gold once it is all there. */
.gauge {
  position: relative;
  width: 4px;
  height: 30px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--ink) 22%, transparent);
  overflow: hidden;
}
.gauge > i {
  position: absolute;
  inset: auto 0 0;
  border-radius: inherit;
  background: var(--ink);
  transition: height var(--dur-base) var(--ease-out);
}
.done .gauge > i {
  background: linear-gradient(180deg, #fff3c9, var(--gold-soft, #f4cf7a));
}
.calm .tab,
.calm .gauge > i {
  transition: none;
}
</style>
