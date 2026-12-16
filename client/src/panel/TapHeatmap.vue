<script setup lang="ts">
// The save's taps per day over the last 53 weeks (behind the 累计敲击 key on the settings page): a column a week,
// Monday on top, coloured in five steps by the save's own quartiles (tapHeatmap.ts).
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import { loadTapDays, online } from "../stores/player";
import { reducedMotion } from "../stores/theme";
import Modal from "../ui/Modal.vue";
import { buildHeatmap, type Heatmap } from "./tapHeatmap";

defineEmits<{ close: [] }>();

const map = shallowRef<Heatmap | null>(null);
const loading = ref(false);
const error = ref("");

async function load() {
  if (loading.value) return;
  error.value = "";
  if (!online.value) {
    error.value = "未连接";
    return;
  }
  loading.value = true;
  const r = await loadTapDays();
  loading.value = false;
  if (r.ok) map.value = buildHeatmap(r.data.days, r.data.today);
  else error.value = r.message;
}
onMounted(load);
watch(online, (on) => { if (on && !map.value) void load(); });

const cells = computed(() => map.value?.columns.flat() ?? []);
const fmt = (n: number) => n.toLocaleString("en-US");

/** The roving tab stop: one cell takes Tab, the arrow keys move it; today's to begin with. */
const stop = ref(-1);
const tabStop = computed(() => (stop.value >= 0 ? stop.value : cells.value.length - 1));
const tip = ref<{ i: number; x: number; y: number; side: "start" | "mid" | "end" } | null>(null);
const grid = ref<HTMLElement>();

function show(el: EventTarget | null) {
  const cell = (el as HTMLElement | null)?.closest?.<HTMLElement>("[data-i]");
  if (!cell) return;
  const i = Number(cell.dataset.i);
  const col = Math.floor(i / 7);
  const side = col < 6 ? "start" : col > (map.value?.columns.length ?? 0) - 7 ? "end" : "mid";
  tip.value = { i, x: cell.offsetLeft + cell.offsetWidth / 2, y: cell.offsetTop, side };
}
/** A focused cell, by Tab or a click, becomes the tab stop the arrow keys move from. */
function focusCell(el: EventTarget | null) {
  show(el);
  if (tip.value) stop.value = tip.value.i;
}
function hide() {
  const focused = grid.value?.contains(document.activeElement) ? document.activeElement : null;
  if (focused) show(focused);
  else tip.value = null;
}
function onKey(e: KeyboardEvent) {
  const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  const next = tabStop.value + step;
  if (next < 0 || next >= cells.value.length) return;
  stop.value = next;
  grid.value?.querySelector<HTMLElement>(`[data-i="${next}"]`)?.focus();
}
</script>

<template>
  <Modal title="敲击记录" heading wider @close="$emit('close')">
    <div class="body">
      <template v-if="map">
        <dl class="stats">
          <div><dt>过去一年</dt><dd>{{ fmt(map.total) }}</dd></div>
          <div><dt>最多的一天</dt><dd>{{ fmt(map.best) }}</dd></div>
          <div><dt>最长连续</dt><dd>{{ fmt(map.streak) }}<small>天</small></dd></div>
        </dl>
        <div class="map">
          <div class="months" aria-hidden="true">
            <span v-for="m in map.months" :key="m.col" :style="{ gridColumn: m.col + 1 }">{{ m.label }}</span>
          </div>
          <div class="weekdays" aria-hidden="true"><span>一</span><span>三</span><span>五</span></div>
          <div
            ref="grid" class="grid" role="group" aria-label="每天的敲击"
            @pointerover="show($event.target)" @pointerleave="hide" @focusin="focusCell($event.target)" @focusout="tip = null"
            @keydown="onKey"
          >
            <i
              v-for="(c, i) in cells" :key="c.day" class="cell" :class="`l${c.level}`" :data-i="i"
              role="img" :aria-label="c.label" :tabindex="i === tabStop ? 0 : -1"
            ></i>
          </div>
          <span
            v-if="tip && cells[tip.i]" class="tip" :class="tip.side" role="tooltip"
            :style="{ left: `${tip.x}px`, top: `${tip.y}px` }"
          >{{ cells[tip.i].label }}</span>
        </div>
        <p class="legend" aria-hidden="true">少<i class="cell l0"></i><i class="cell l1"></i><i class="cell l2"></i><i class="cell l3"></i><i class="cell l4"></i>多</p>
      </template>
      <p v-else-if="error" class="quiet" role="alert">
        <span>{{ error }}</span>
        <button v-if="online" type="button" class="ui-btn small" @click="load">重试</button>
      </p>
      <p v-else class="quiet" role="status" aria-label="加载中"><i class="dots" :class="{ calm: reducedMotion }" aria-hidden="true"></i></p>
    </div>
  </Modal>
</template>

<style scoped>
/* The grid's size, so the sheet keeps its height from loading to the map. */
.body {
  min-height: 214px;
  display: flex;
  flex-direction: column;
}
.stats {
  display: flex;
  gap: 48px;
  margin: 0 0 18px;
}
.stats div {
  display: flex;
  flex-direction: column-reverse;
  gap: 6px;
}
.stats dt {
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-3);
}
.stats dd {
  margin: 0;
  font: 800 var(--fs-title)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.stats small {
  margin-left: 3px;
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
}

/* 53 columns of 11px days, 3px apart, after a column of weekday names. */
.map {
  --cell: 11px;
  --gap: 3px;
  --lead: 18px;
  /* The focus ring's colour, worked out here on paper: a lit cell is a solid ground, and the Aulos look would give
     it the solid's dark ink. */
  --ring: var(--focus, var(--ink));
  position: relative;
  display: grid;
  grid-template-columns: var(--lead) auto;
  grid-template-rows: auto auto;
  column-gap: 6px;
  row-gap: 6px;
  align-self: flex-start;
}
.months {
  grid-column: 2;
  display: grid;
  grid-template-columns: repeat(53, var(--cell));
  column-gap: var(--gap);
  height: 12px;
  font: 700 var(--fs-caption)/12px var(--font);
  color: var(--ink-3);
}
.months span {
  grid-row: 1;
  white-space: nowrap;
}
.weekdays {
  grid-column: 1;
  grid-row: 2;
  display: grid;
  grid-template-rows: repeat(7, var(--cell));
  row-gap: var(--gap);
  font: 700 10px/var(--cell) var(--font);
  color: var(--ink-3);
}
/* Rows 1, 3 and 5: 一, 三, 五. */
.weekdays span:nth-child(1) { grid-row: 1; }
.weekdays span:nth-child(2) { grid-row: 3; }
.weekdays span:nth-child(3) { grid-row: 5; }
.grid {
  grid-column: 2;
  grid-row: 2;
  display: grid;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, var(--cell));
  grid-auto-columns: var(--cell);
  gap: var(--gap);
}

/* No taps: a quiet tonal slot. With taps: four steps up the coral ramp. */
.cell {
  display: block;
  width: 11px;
  height: 11px;
  border-radius: 2px;
  outline: none;
}
.cell.l0 { background: var(--c-100); --paper: 1; }
.cell.l1 { background: var(--c-300); --paper: 0; }
.cell.l2 { background: var(--c-400); --paper: 0; }
.cell.l3 { background: var(--c-500); --paper: 0; }
.cell.l4 { background: var(--c-600); --paper: 0; }
/* On the night the steps go from dim to bright, as light does: the first is coral thinned on the night (the dark looks
   turn --c-300 to graphite), then deep coral up to the lightest. */
:root[data-theme="aulos"] .cell.l1 {
  background: color-mix(in oklab, var(--c-400) 45%, var(--surface));
}
:root[data-theme="aulos"] .cell.l2 { background: var(--c-600); }
:root[data-theme="aulos"] .cell.l4 { background: var(--c-400); }
/* On the circus look the five steps deepen into the tent red and velvet ramp. */
:root[data-theme="circus"] .cell.l0 { background: var(--c-100); }
:root[data-theme="circus"] .cell.l1 { background: var(--c-300); }
:root[data-theme="circus"] .cell.l2 { background: var(--c-500); }
:root[data-theme="circus"] .cell.l3 { background: var(--c-700); }
:root[data-theme="circus"] .cell.l4 { background: var(--c-800); }
:root[data-theme="circus"] .tip { box-shadow: inset 0 0 0 1px var(--rose-gold-edge); }
:root[data-theme="circus"] .dots {
  background: radial-gradient(circle 3px, var(--c-700) 96%, transparent) 0 0 / 11px 6px repeat-x;
}
.grid .cell:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}

/* A small solid label over the day, kept inside the sheet at either end of the year. */
.tip {
  position: absolute;
  z-index: 1;
  margin-top: -6px;
  padding: 4px 8px;
  border-radius: var(--radius-s);
  background: var(--c-900);
  --paper: 0;
  color: var(--on-ink);
  font: 700 var(--fs-caption)/1.3 var(--font);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
  transform: translate(-50%, -100%);
}
.tip.start {
  transform: translate(-12px, -100%);
}
.tip.end {
  transform: translate(calc(-100% + 12px), -100%);
}

.legend {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 3px;
  width: calc(18px + 6px + 53 * 11px + 52 * 3px);
  margin: 10px 0 0;
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-3);
}
.legend .cell:first-of-type {
  margin-left: 3px;
}
.legend .cell:last-of-type {
  margin-right: 3px;
}

.quiet {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin: 0;
  font-size: var(--fs-body);
  color: var(--ink-3);
}
.dots {
  width: 33px;
  height: 6px;
  background: radial-gradient(circle 3px, var(--c-400) 96%, transparent) 0 0 / 11px 6px repeat-x;
  --paper: 0;
  animation: wait 900ms steps(3, jump-none) infinite;
}
.dots.calm {
  animation: none;
}
@keyframes wait {
  from { clip-path: inset(0 22px 0 0); }
  to { clip-path: inset(0 0 0 0); }
}
</style>
