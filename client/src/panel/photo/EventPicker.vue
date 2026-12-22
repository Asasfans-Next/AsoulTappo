<script setup lang="ts">
// Every event of the official photocards' page (官周), as tickets by year, newest first: a still of its key visual with
// its title on it, then the stub with its name and how much of its box and its signed poster the save holds. An event
// all of whose sides are in is tagged. The tickets lie in the dialog's tonal well. Picking one shows it; the one on show is marked.
import { computed } from "vue";
import { manifest } from "../../manifest";
import { decodeBits, getPoster, pieceCount } from "../../posters";
import { photoItems } from "../../photocards";
import { seriesArt, seriesPoster } from "../../photo/art";
import { photoView } from "../../stores/photocards";
import { posterState } from "../../stores/posters";
import Modal from "../../ui/Modal.vue";

const props = defineProps<{
  /** The events, each a series, in the page's order. */
  events: readonly string[];
  current: string;
  /** The events with a box on sale. */
  boxes: readonly string[];
  /** Each event's signed poster, by series. */
  posters: Readonly<Record<string, string>>;
}>();
const emit = defineEmits<{ pick: [id: string]; close: [] }>();

const css = (c: readonly number[]) => c.map((v) => Math.round(v * 255)).join(" ");
const tickets = computed(() => props.events.map((id, order) => {
  const series = manifest.photocards.find((s) => s.id === id);
  const art = seriesArt(id), poster = props.posters[id] ? getPoster(props.posters[id]!) : undefined;
  const sides: { label: string; got: number; of: number }[] = [];
  if (props.boxes.includes(id)) {
    const items = photoItems(id), owned = photoView(id).owned;
    sides.push({ label: "小卡", got: items.filter((i) => owned.has(i.id)).length, of: items.length });
  }
  if (poster) {
    const n = pieceCount(poster), save = posterState.value?.[poster.id];
    sides.push({ label: "海报", got: save ? save.have ?? decodeBits(save.bits, n).reduce((a, b) => a + b, 0) : 0, of: n });
  }
  return {
    id, order,
    name: series?.name ?? poster?.name ?? id,
    event: series?.event ?? "",
    year: (series?.event ?? "").match(/20\d\d/)?.[0] ?? id.match(/20\d\d/)?.[0] ?? "",
    shot: art?.stage?.focus[2] ?? seriesPoster(id),
    title: art?.stage?.title,
    board: { "--board": css(art?.look.box ?? [0.98, 0.59, 0.43]) },
    sides: sides.map((s) => ({ ...s, fill: s.of ? s.got / s.of : 0 })),
    done: sides.length > 0 && sides.every((s) => s.of > 0 && s.got === s.of),
  };
}));
/** By year, the latest first; an event without one last. */
const years = computed(() => {
  const by = new Map<string, typeof tickets.value>();
  for (const t of tickets.value) by.set(t.year, [...(by.get(t.year) ?? []), t]);
  return [...by.entries()].sort(([a], [b]) => (b || "0").localeCompare(a || "0")).map(([year, list]) => ({ year, list }));
});

function pick(id: string): void {
  if (id !== props.current) emit("pick", id);
  emit("close");
}
</script>

<template>
  <Modal title="全部演出" heading wide well @close="emit('close')">
    <div class="events">
      <section v-for="y in years" :key="y.year" class="year">
        <h4 v-if="y.year"><b>{{ y.year }}</b><i>{{ y.list.length }} 场</i></h4>
        <div class="row">
          <button
            v-for="t in y.list" :key="t.id" type="button" class="ticket" :class="{ on: t.id === current, done: t.done }" :style="t.board"
            :aria-current="t.id === current ? 'true' : undefined" @click="pick(t.id)"
          >
            <span class="shot">
              <img v-if="t.shot" class="still" :src="t.shot" alt="" draggable="false" loading="lazy" />
              <img v-if="t.title" class="logo" :src="t.title" :alt="t.name" draggable="false" />
              <b v-else class="logo-text">{{ t.name }}</b>
              <span v-if="t.id === current" class="now">正在看</span>
              <span v-if="t.done" class="stamp ui-tag on-art" aria-label="已集齐">集齐</span>
            </span>
            <span class="stub">
              <span class="head"><b>{{ t.name }}</b><i v-if="t.event">{{ t.event }}</i></span>
              <span v-for="s in t.sides" :key="s.label" class="side" :class="{ full: s.of > 0 && s.got === s.of }">
                <em>{{ s.label }}</em>
                <span class="bar" aria-hidden="true"><i :style="{ width: `${s.fill * 100}%` }"></i></span>
                <span class="n"><b>{{ s.got }}</b>/{{ s.of }}</span>
              </span>
            </span>
          </button>
        </div>
      </section>
    </div>
  </Modal>
</template>

<style scoped>
.events {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 0 24px 24px;
}
.year h4 {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0 0 10px;
}
.year h4 b {
  font: 800 22px/1 var(--font-latin);
  color: var(--ink);
  letter-spacing: 0.04em;
}
.year h4 i {
  font: 700 var(--fs-label)/1 var(--font);
  font-style: normal;
  color: var(--ink-3);
}
.row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
/* A ticket: the still above the tear, the stub below, notched at the tear on both sides. The stub is edged in a pale
   step of the event's colour, round the notches too, as its tear is. */
.ticket {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 0;
  border: 0;
  border-radius: 12px;
  --tear-y: 132px;
  --notch: 8px;
  --edge: color-mix(in oklab, rgb(var(--board)) 38%, var(--surface));
  background:
    radial-gradient(circle calc(var(--notch) + 1.5px) at 0 var(--tear-y), var(--edge) 97%, transparent),
    radial-gradient(circle calc(var(--notch) + 1.5px) at 100% var(--tear-y), var(--edge) 97%, transparent),
    var(--surface);
  --paper: 1;
  box-shadow: inset 0 0 0 1.5px var(--edge);
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  -webkit-mask: radial-gradient(circle var(--notch) at 0 var(--tear-y), transparent 98%, #000),
    radial-gradient(circle var(--notch) at 100% var(--tear-y), transparent 98%, #000);
  -webkit-mask-composite: source-in;
  mask: radial-gradient(circle var(--notch) at 0 var(--tear-y), transparent 98%, #000),
    radial-gradient(circle var(--notch) at 100% var(--tear-y), transparent 98%, #000);
  mask-composite: intersect;
  filter: drop-shadow(0 1px 1px rgb(var(--shadow-rgb) / 0.12)) drop-shadow(0 6px 10px rgb(var(--shadow-rgb) / 0.14));
  transition: transform var(--dur-base) var(--ease-spring), filter var(--dur-base);
}
.ticket:hover {
  transform: translateY(-2px);
  filter: drop-shadow(0 1px 1px rgb(var(--shadow-rgb) / 0.12)) drop-shadow(0 10px 14px rgb(var(--shadow-rgb) / 0.2));
}
.ticket:focus-visible {
  outline: 2px solid var(--c-500);
  outline-offset: 3px;
}
:root[data-theme="circus"] .ticket:focus-visible {
  outline-color: var(--c-700);
}
.ticket.on {
  filter: drop-shadow(0 0 0 rgb(var(--board))) drop-shadow(0 0 1.5px rgb(var(--board))) drop-shadow(0 0 10px rgb(var(--board) / 0.55));
}
.shot {
  position: relative;
  display: block;
  height: var(--tear-y);
  overflow: hidden;
  border-radius: 12px 12px 0 0;
  background: rgb(var(--board));
}
.still {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 600ms var(--ease-out);
}
.ticket:hover .still {
  transform: scale(1.05);
}
.shot::after {
  content: "";
  position: absolute;
  inset: 40% 0 0;
  background: linear-gradient(180deg, transparent, rgb(12 6 30 / 0.55));
}
.logo {
  position: absolute;
  z-index: 1;
  left: 10px;
  right: 34%;
  bottom: 8px;
  max-height: 44%;
  object-fit: contain;
  object-position: left bottom;
  filter: drop-shadow(0 0 1px rgb(20 6 60 / 0.9)) drop-shadow(0 1px 6px rgb(176 138 255 / 0.7));
}
.logo-text {
  position: absolute;
  z-index: 1;
  left: 10px;
  bottom: 8px;
  font: 800 18px/1 var(--font);
  color: #fff;
  text-shadow: 0 1px 6px rgb(12 6 30 / 0.7);
}
.now {
  position: absolute;
  z-index: 1;
  top: 8px;
  left: 8px;
  padding: 4px 8px;
  border-radius: 999px;
  background: #fff;
  color: color-mix(in oklab, rgb(var(--board)) 40%, #000);
  font: 800 11px/1 var(--font);
  letter-spacing: 0.08em;
  box-shadow: 0 2px 6px rgb(0 0 0 / 0.25);
}
/* All its sides in: a flat coral tag across from 正在看. */
.stamp {
  position: absolute;
  z-index: 1;
  top: 8px;
  right: 8px;
  box-shadow: 0 2px 6px rgb(0 0 0 / 0.25);
}
.stub {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 10px 14px 13px;
  border-top: 1.5px dashed var(--edge);
}
.head {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.head b {
  font: 800 var(--fs-strong)/1.1 var(--font);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.head i {
  font: 700 var(--fs-label)/1.2 var(--font);
  font-style: normal;
  color: var(--ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.side {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 8px;
}
.side em {
  font: 800 var(--fs-label)/1 var(--font);
  font-style: normal;
  color: var(--ink-2);
}
.bar {
  height: 4px;
  border-radius: 2px;
  background: var(--c-100);
  overflow: hidden;
}
.bar > i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: rgb(var(--board));
}
.n {
  font: 700 var(--fs-label)/1 var(--font-latin);
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
}
.n b {
  font-weight: 800;
  color: var(--ink);
}
</style>
