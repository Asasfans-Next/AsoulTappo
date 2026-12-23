<script setup lang="ts">
// The week (周议程): a ticket for each day, its date on the stub and its broadcasts in the order they are on, each with
// a cell of its own, all of one height: its members' faces, when it is, who and what kind, and its title. Days gone by are punched
// and lie flat, today says so on its stub, and the one on now is the largest. A show of several members has the ticket's
// full width, one with a key visual the whole ticket. A broadcast pressed opens its details, a day's date opens that day.
import { computed, onMounted, useTemplateRef, watch } from "vue";
import type { CalendarEventItem, CalendarMember } from "../../calendar/types";
import { liveTitle } from "../../calendar/title";
import { settings } from "../../stores/settings";
import { reducedMotion } from "../../stores/theme";
import { memberLook, splitTag } from "./memberLook";
import MemberFace from "./MemberFace.vue";
import {
  formatScheduleTime, getTicketState, isPreLive, memberNameForId, shownMemberIds, toScheduleDateKey,
  type WeekAgendaDay,
} from "./scheduleView";
import { showArt } from "./showArt";

const props = defineProps<{
  days: readonly WeekAgendaDay[];
  todayKey: string;
  members: Readonly<Record<string, CalendarMember>>;
  nowSec: number;
}>();
const emit = defineEmits<{ select: [event: CalendarEventItem]; day: [date: string] }>();

const STATE_TEXT: Record<string, string> = { live: "直播时段中", cancelled: "已取消" };

function item(ev: CalendarEventItem) {
  const zone = settings.scheduleZone;
  const ticket = getTicketState(ev, props.nowSec, zone);
  const state = ticket === "live" && isPreLive(ev, props.nowSec, zone) ? "upcoming" : ticket;
  const { ids } = memberLook(ev.memberIds, props.members);
  const { tag, rest } = splitTag(liveTitle(ev.title, ev.label));
  const art = ev.startAt == null ? null : showArt(ev.title, toScheduleDateKey(ev.startAt, "beijing"));
  const names = shownMemberIds(ev.memberIds).map((id) => memberNameForId(id, props.members)).join("、");
  return {
    ev, ids, art, state, title: rest,
    time: ev.allDay || ev.startAt == null ? "全天" : formatScheduleTime(ev.startAt, zone),
    who: ids.length > 2 ? "A-SOUL" : names,
    kind: STATE_TEXT[state] ?? art?.occasion ?? (tag || ev.label || ""),
  };
}
const rows = computed(() => props.days.map((d) => {
  const items = d.events.map(item);
  return { ...d, past: d.date < props.todayKey, items, gala: items.some((x) => x.art) };
}));

/** The week opens at the day picked, today unless another was, and keeps it in sight. */
const listEl = useTemplateRef<HTMLElement>("listEl");
onMounted(() => {
  const day = listEl.value!.querySelector(".selected"), view = listEl.value!.closest(".ui-scroll");
  if (day && view) view.scrollTop += day.getBoundingClientRect().top - view.getBoundingClientRect().top;
});
watch(() => props.days.find((d) => d.isSelected)?.date, () => {
  listEl.value?.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
}, { flush: "post" });
</script>

<template>
  <ol ref="listEl" class="week" :class="{ calm: reducedMotion }" aria-label="本周日程">
    <li v-for="d in rows" :key="d.date" class="day" :class="{ past: d.past, today: d.isToday, selected: d.isSelected, gala: d.gala }">
      <i class="paper" aria-hidden="true"><i></i></i>
      <button type="button" class="date" :aria-label="`${d.shortDate} ${d.weekdayName}，看这天`" @click="emit('day', d.date)">
        <small>{{ d.isToday ? "今天" : d.weekdayName }}</small><b>{{ Number(d.date.slice(8)) }}</b>
      </button>
      <div v-if="d.items.length" class="items">
        <button
          v-for="x in d.items" :key="x.ev.id" type="button" class="item"
          :class="[x.state, { art: x.art, wide: x.ids.length > 1 || x.state === 'live' }]"
          :style="x.art ? { '--kv': `url('${x.art.wide}')` } : undefined" :title="x.title" @click="emit('select', x.ev)"
        >
          <span v-if="x.ids.length && !x.art" class="faces" aria-hidden="true">
            <MemberFace v-for="id in x.ids.slice(0, 3)" :id="id" :key="id" />
          </span>
          <span class="words">
            <span class="by"><b class="time">{{ x.time }}</b><span v-if="x.who">{{ x.who }}</span><span v-if="x.kind" class="kind">{{ x.kind }}</span></span>
            <span class="title">{{ x.title }}</span>
          </span>
        </button>
      </div>
      <p v-else class="none">没有安排</p>
    </li>
  </ol>
</template>

<style scoped>
.week {
  --stub: 62px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin: 0;
  padding: 0;
  list-style: none;
}
button {
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid var(--c-400);
  outline-offset: 1px;
}
.day {
  position: relative;
  display: flex;
  min-height: 62px;
  color: var(--ink);
  --paper: 1;
  --cell: color-mix(in srgb, var(--c-100) 62%, var(--surface));
}
.day.past {
  --cell: color-mix(in srgb, var(--surface) 72%, var(--c-100));
}
/* ---- The ticket's paper, under its words: bitten where the stub tears off. */
.paper {
  position: absolute;
  inset: 0;
  filter: drop-shadow(0 2px 3px rgba(var(--c-900-rgb), 0.1));
  pointer-events: none;
}
.paper > i {
  --bite: 6px;
  --edge: #000 calc(var(--bite) + 0.5px);
  position: absolute;
  inset: 0;
  border-radius: var(--radius-l);
  background:
    radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px) calc(var(--stub) - 1.5px) 8px / 3px 6px repeat-y,
    radial-gradient(circle, color-mix(in srgb, var(--c-300) 55%, transparent) 1px, transparent 1.4px) 0 0 / 7px 7px,
    var(--surface);
  background-size: 3px 6px, 7px 7px, auto;
  -webkit-mask:
    radial-gradient(circle at var(--stub) 0, transparent var(--bite), var(--edge)),
    radial-gradient(circle at var(--stub) 100%, transparent var(--bite), var(--edge));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at var(--stub) 0, transparent var(--bite), var(--edge)),
    radial-gradient(circle at var(--stub) 100%, transparent var(--bite), var(--edge));
  mask-composite: intersect;
}
/* The dots of the stub stop at the perforation. */
.paper > i::after {
  content: "";
  position: absolute;
  inset: 0 0 0 calc(var(--stub) + 1.5px);
  background: var(--surface);
}
.today .paper > i {
  background-color: var(--c-200);
}
/* Gone by: flat, and punched at its edge. */
.past .paper {
  filter: none;
}
.past .paper > i {
  background-color: color-mix(in srgb, var(--c-100) 50%, transparent);
  background-image: radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px);
  background-position: calc(var(--stub) - 1.5px) 8px;
  background-size: 3px 6px;
  background-repeat: repeat-y;
  -webkit-mask:
    radial-gradient(circle at var(--stub) 0, transparent var(--bite), var(--edge)),
    radial-gradient(circle at var(--stub) 100%, transparent var(--bite), var(--edge)),
    radial-gradient(circle at 0 50%, transparent 7px, #000 7.5px);
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at var(--stub) 0, transparent var(--bite), var(--edge)),
    radial-gradient(circle at var(--stub) 100%, transparent var(--bite), var(--edge)),
    radial-gradient(circle at 0 50%, transparent 7px, #000 7.5px);
  mask-composite: intersect;
}
.past .paper > i::after {
  content: none;
}

/* ---- The stub: which day. */
.date {
  position: relative;
  flex: none;
  width: var(--stub);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0;
  border-radius: var(--radius-l) 0 0 var(--radius-l);
}
.date small {
  font: 800 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
}
.date b {
  font: 800 30px/0.9 var(--font-latin);
  font-variant-numeric: tabular-nums;
  transition: scale var(--dur-fast) var(--ease-out);
}
.date:hover b {
  scale: 1.1;
}
.today .date small {
  padding: 3px 7px;
  border-radius: 6px;
  background: var(--pick);
  --paper: 0;
  color: var(--pick-ink);
}
.today .date b {
  font-size: 36px;
  color: var(--coral-ink);
}
.selected:not(.today, .gala) .date b {
  color: var(--coral-ink);
}
.selected:not(.today) .date::after {
  content: "";
  width: 20px;
  height: 3px;
  border-radius: 2px;
  background: var(--pick);
}

/* ---- What is on. */
.items {
  position: relative;
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 6px;
  padding: 8px 8px 8px 9px;
}
.none {
  position: relative;
  align-self: center;
  margin: 0;
  padding: 0 14px;
  font: 600 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
}
.item {
  --face: 56px;
  min-width: 0;
  /* Room for a title of two lines, so that a long one does not make its row taller than the others. */
  min-height: var(--face);
  display: flex;
  gap: 7px;
  padding: 0 5px 0 0;
  border-radius: 11px;
  background: var(--cell);
}
/* The faces fill their end of the cell, on a breath of the member's colour. They are cut by the cell and not by their
 * own pictures, which end flat above a bow: --face is the cell's height, and a face is drawn a little taller. */
.faces {
  flex: none;
  display: flex;
  overflow: hidden;
  border-radius: 11px 0 0 11px;
}
.faces > .member-face {
  justify-content: center;
  /* Wide enough for both hands. */
  width: calc(var(--face) * 1.1);
  height: var(--face);
  overflow: hidden;
  background: color-mix(in srgb, var(--m) 20%, var(--surface));
}
.faces > .member-face :deep(svg) {
  flex: none;
  width: calc(var(--face) * 1.18);
  transform-origin: 50% 100%;
  transition: scale var(--dur-release) var(--ease-spring);
}
.item:hover .member-face :deep(svg) {
  scale: 1.06;
}
.words {
  flex: 1;
  min-width: 0;
  align-self: center;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.by {
  display: flex;
  align-items: center;
  gap: 6px;
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
  white-space: nowrap;
}
.time {
  font: 800 19px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.kind {
  font-weight: 500;
}
.title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  font: 800 var(--fs-body)/1.2 var(--font);
  word-break: break-word;
}
.item:hover .title {
  color: var(--coral-ink);
}
/* Over: faint, until pointed at. */
.item.ended:not(.art) :is(.time, .title) {
  color: var(--ink-2);
}
.item.ended .faces {
  opacity: 0.5;
  transition: opacity var(--dur-fast);
}
.item.ended:hover .faces {
  opacity: 1;
}
.past .date b {
  color: var(--ink-3);
}
/* Several members' faces take the ticket's full width. */
.item.wide {
  grid-column: 1 / -1;
}
/* On now: the largest, in a frame of its own. */
.item.live {
  --face: 76px;
  gap: 12px;
  padding-right: 12px;
  background: color-mix(in srgb, var(--c-500) 12%, var(--surface));
  box-shadow: 0 0 0 2px var(--c-500);
}
.item.live .time {
  font-size: 24px;
}
.item.live .title {
  font-size: var(--fs-section);
}
.item.live .kind {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 6px;
  border-radius: 5px;
  background: var(--pick);
  --paper: 0;
  color: var(--pick-ink);
  font-weight: 700;
}
.item.live .kind::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  animation: on-air 1.6s ease-in-out infinite;
}
.calm .item.live .kind::before {
  animation: none;
}
@keyframes on-air {
  50% { opacity: 0.25; }
}
.item.cancelled :is(.time, .title) {
  text-decoration: line-through;
  color: var(--ink-3);
}
.item.cancelled .kind {
  color: var(--bad-ink);
}

/* ---- A show on its key visual: a gala ticket, as the album has it (tickets/FolderTicket.vue). */
.gala .paper > i {
  background: radial-gradient(circle, #E5B872 1.1px, transparent 1.5px) calc(var(--stub) - 1.5px) 8px / 3px 6px repeat-y, #5E121E;
}
.gala .paper > i::after {
  background: #5E121E;
}
.gala .date :is(small, b) {
  color: #FFE3A6;
}
.gala.selected .date::after {
  background: #FFE3A6;
}
.gala .items {
  padding: 2px 2px 2px 3px;
}
.item.art {
  min-height: 112px;
  padding: 12px 14px;
  border-radius: 4px 14px 14px 4px;
  background: linear-gradient(90deg, rgb(62 10 18 / 0.86) 8%, rgb(62 10 18 / 0.3) 44%, transparent 66%), var(--kv) 50% 9% / cover #5E121E;
  --paper: 0;
  color: #fff;
}
.item.art .words {
  align-self: flex-end;
}
.item.art :is(.by, .time),
.item.art:hover .title {
  color: inherit;
}
.item.art .time {
  font-size: 28px;
}
.item.art .kind {
  padding: 3px 6px;
  border-radius: 5px;
  font-weight: 700;
  background: #FFE3A6;
  color: #5E121E;
}
.item.art .title {
  font: 800 var(--fs-heading)/1.2 var(--font);
}

/* On the dark sheet: cells lifted off the ticket, and enough colour behind the dark hair. */
:root[data-theme="aulos"] .day {
  --cell: color-mix(in srgb, #fff 7%, var(--surface));
}
:root[data-theme="aulos"] .faces > .member-face {
  background: color-mix(in srgb, var(--m) 40%, #3a3a42);
}
:root[data-theme="aulos"] .past .paper > i {
  background-color: color-mix(in srgb, var(--surface) 62%, #0d0d10);
}
:root[data-theme="circus"] .today .date small,
:root[data-theme="circus"] .item.live .kind {
  background: var(--velvet);
  color: var(--surface);
}
@media (prefers-reduced-motion: reduce) {
  .date b,
  .faces > .member-face :deep(svg) {
    transition: none;
  }
}
</style>
