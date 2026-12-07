<script setup lang="ts">
// The events of the official photocards' page (官周) as tickets tucked in along its left edge: the year on the stub, the
// event's name down the rest, in the colour of its box. The event on show is pulled out; pulling another shows that one.
// They stay where they are whether the event's box or its poster is on show, so going between the two moves nothing.
import { computed } from "vue";
import { manifest } from "../../manifest";
import { seriesArt } from "../../photo/art";
import { reducedMotion } from "../../stores/theme";

const props = defineProps<{
  /** The events, each a series, from the top. */
  events: readonly string[];
  current: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ pick: [id: string] }>();

const css = (c: readonly number[]) => c.map((v) => Math.round(v * 255)).join(" ");
/** Relative luminance of a colour 0 to 1 per channel. */
const lum = (c: readonly number[]) => c.map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i]!, 0);
/** Past this the board is lettered in its own dark rather than in white. */
const LIGHT = 0.32;

/** The event on show stands on its key visual. */
const staged = computed(() => !!seriesArt(props.current)?.stage);
const tickets = computed(() => props.events.map((id) => {
  const series = manifest.photocards.find((s) => s.id === id);
  const board = seriesArt(id)?.look.box ?? [0.98, 0.59, 0.43];
  return {
    id, name: series?.name ?? manifest.posters?.find((p) => p.signs[0]?.series === id)?.name ?? id,
    year: series?.event.match(/20\d\d/)?.[0] ?? "",
    style: { "--board": css(board) }, light: lum(board) > LIGHT,
  };
}));

function onKey(e: KeyboardEvent): void {
  const n = props.events.length;
  const at = props.events.indexOf(props.current);
  const to = e.key === "ArrowDown" ? (at + 1) % n : e.key === "ArrowUp" ? (at - 1 + n) % n
    : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
  if (to < 0 || props.disabled) return;
  e.preventDefault();
  emit("pick", props.events[to]!);
  requestAnimationFrame(() => (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(".ticket.on")?.focus());
}
</script>

<template>
  <div
    class="event-rack" :class="{ calm: reducedMotion, staged }" role="tablist" aria-label="演出" aria-orientation="vertical"
    @keydown="onKey"
  >
    <button
      v-for="t in tickets" :key="t.id" type="button" role="tab" class="ticket" :class="{ on: t.id === current, light: t.light }"
      :style="t.style" :aria-selected="t.id === current" :tabindex="t.id === current ? 0 : -1" :disabled="disabled && t.id !== current"
      :title="`${t.year} ${t.name}`" @click="t.id !== current && emit('pick', t.id)"
    >
      <span class="stub">{{ t.year }}</span>
      <span class="name">{{ t.name }}</span>
    </button>
  </div>
</template>

<style scoped>
.event-rack {
  position: absolute;
  z-index: 3;
  left: 0;
  top: 50%;
  translate: 0 -54%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: none;
}
/* A ticket stands out of the page's edge by this much while tucked in, and by all of it when pulled out. */
.ticket {
  --out: 0px;
  --tucked: -12px;
  --ink: #fff;
  pointer-events: auto;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 32px;
  padding: 0;
  border: 0;
  border-radius: 0 7px 7px 0;
  background:
    linear-gradient(90deg, transparent 60%, rgb(255 255 255 / 0.16)),
    linear-gradient(180deg, color-mix(in oklab, rgb(var(--board)) 86%, #fff), rgb(var(--board)));
  box-shadow: inset -1px 0 0 rgb(255 255 255 / 0.3), inset 0 1px 0 rgb(255 255 255 / 0.3), inset 0 -1px 0 rgb(0 0 0 / 0.06);
  color: var(--ink);
  font: inherit;
  cursor: pointer;
  transform: translateX(var(--tucked));
  opacity: 0.8;
  /* The notches either side of the tear line, cut out of the ticket. */
  -webkit-mask: radial-gradient(circle 4px at 0 34px, transparent 98%, #000) , radial-gradient(circle 4px at 100% 34px, transparent 98%, #000);
  -webkit-mask-composite: source-in;
  mask: radial-gradient(circle 4px at 0 34px, transparent 98%, #000), radial-gradient(circle 4px at 100% 34px, transparent 98%, #000);
  mask-composite: intersect;
  filter: drop-shadow(0 3px 5px rgb(var(--shadow-rgb) / 0.18));
  transition: transform var(--dur-base) var(--ease-spring), opacity var(--dur-base), filter var(--dur-base);
}
.ticket.light {
  --ink: color-mix(in oklab, rgb(var(--board)) 22%, #1b1030);
}
.ticket:hover:not(:disabled):not(.on) {
  transform: translateX(calc(var(--tucked) + 4px));
  filter: drop-shadow(0 3px 5px rgb(var(--shadow-rgb) / 0.18)) brightness(1.06);
}
.ticket.on {
  transform: translateX(var(--out));
  opacity: 1;
  cursor: default;
  filter: drop-shadow(0 4px 9px rgb(var(--shadow-rgb) / 0.26)) drop-shadow(0 0 8px rgb(var(--board) / 0.55));
}
.ticket:disabled:not(.on) {
  opacity: 0.45;
  cursor: default;
}
.ticket:focus-visible {
  outline: 2px solid var(--focus, var(--c-500));
  outline-offset: 2px;
}
.staged .ticket {
  filter: drop-shadow(0 3px 8px rgb(0 0 0 / 0.35));
}
.staged .ticket.on {
  filter: drop-shadow(0 4px 12px rgb(0 0 0 / 0.4)) drop-shadow(0 0 10px rgb(var(--board) / 0.6));
}
.stub {
  box-sizing: border-box;
  height: 34px;
  padding-top: 5px;
  writing-mode: vertical-rl;
  font: 700 11px/1 var(--font-latin);
  letter-spacing: 0.06em;
  opacity: 0.86;
}
/* The tear line between the stub and the ticket. */
.name {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 0 9px;
  border-top: 1.5px dashed color-mix(in srgb, var(--ink) 45%, transparent);
  writing-mode: vertical-rl;
  font: 800 13px/30px var(--font);
  letter-spacing: 0.14em;
  white-space: nowrap;
}
.calm .ticket {
  transition: none;
}
</style>
