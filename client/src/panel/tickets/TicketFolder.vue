<script setup lang="ts">
// The save's live tickets (票夹) for the month the calendar is on, as an album page: the tickets held, oldest first,
// three to a row (a wide one takes two, a gala ticket the row, and later ones fill the gaps they leave), each a little
// askew like a stub pressed into a book, and at the end the ticket of each broadcast on
// now coming out of its slot as it is earned (WatchingTicket.vue). Under the album one key says how many of the
// month's broadcasts can still be made up for; it opens their list, each with its 补票 key. Those missed for good are
// left out. The schedule's heading says how many the month holds, and 全勤 once that is all of them. Make-up happens
// here only: the schedule's cards and the small calendar bring a ticket into view (`seek`, `seekDay`). Nobody else
// sees any of it.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from "vue";
import { toScheduleDateKey } from "../../calendar/time";
import type { CalendarEventItem } from "../../calendar/types";
import type { LiveTicketType, TicketMakeupOffer } from "../../net/api";
import { economy } from "../../stores/economy";
import { settings } from "../../stores/settings";
import {
  loadTicketFolder, ticketBuyError, ticketBuying, ticketFolder, ticketMemberName, ticketProgress, ticketsEnabled,
  ticketsError, ticketsLoading, ticketTypeLabels,
} from "../../stores/tickets";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import { isGroupStream, shownMemberIds, WEEKDAY_NAMES, weekdayOfDateKey } from "../schedule/scheduleView";
import { makeupDaysLeft, watchingEntries, type FolderEntry } from "./folder";
import FolderTicket from "./FolderTicket.vue";
import { ticketShape } from "./shape";
import WatchingTicket from "./WatchingTicket.vue";

const props = defineProps<{
  /** The month the calendar is on. */
  year: number;
  month: number;
  /** The month's tickets (folder.ts folderEntries), worked out by the schedule, whose heading counts them too. */
  entries: readonly FolderEntry[];
  /** The schedule's broadcasts the calendar has, the month among them. */
  events: readonly CalendarEventItem[];
  nowSec: number;
  /** The page is in sight: the progress of a ticket being earned counts on only then. */
  pageActive: boolean;
  /** A ticket to bring into view and light once it is in the album or the make-up list, by its id or as the first of a
   *  day; a new `n` asks again. */
  seek?: { id?: string; date?: string; n: number } | null;
}>();
const emit = defineEmits<{ makeup: [offer: TicketMakeupOffer] }>();

const monthKey = computed(() => `${props.year}-${String(props.month).padStart(2, "0")}`);
const tickets = computed(() => ticketFolder.value?.tickets ?? []);
const held = computed(() => props.entries.filter((e) => e.state === "held"));
const owed = computed(() => props.entries.filter((e) => e.state === "makeup"));
/** The schedule's own label; a broadcast it no longer has, by its type. */
const kindOf = (e: FolderEntry) => e.label || ticketTypeLabels[(e.ticket ?? e.offer)?.type ?? "other"];
/** A ticket has its type from the server; one still being earned, from the schedule's label. */
const typeOf = (e: Pick<FolderEntry, "ticket" | "offer" | "label"> | { label: string }): LiveTicketType =>
  ("ticket" in e && e.ticket?.type) || (/突击/.test(e.label) ? "surprise" : "regular");
const shapeOf = (e: Pick<FolderEntry, "label" | "title" | "members" | "date"> & Partial<Pick<FolderEntry, "ticket" | "offer">>) =>
  ticketShape({ type: typeOf(e), title: e.title, members: e.members, date: e.date });
const names = (e: Pick<FolderEntry, "members">) => isGroupStream(e.members)
  ? "A-SOUL"
  : (shownMemberIds(e.members) as FolderEntry["members"]).map(ticketMemberName).join(" · ");
/** The broadcasts on now whose tickets are being earned, while the desk is online. */
const watching = computed(() => watchingEntries({
  watching: ticketFolder.value?.watching ?? [], events: props.events, tickets: tickets.value, nowSec: props.nowSec,
  zone: settings.scheduleZone,
}).flatMap((entry) => {
  const progress = ticketProgress.value.get(entry.id);
  return progress && entry.date.startsWith(monthKey.value) ? [{ entry, progress }] : [];
}));
/** The minutes that earn a ticket, for the empty album: from the server, or the economy an older server sends. */
const minutes = computed(() => {
  const required = ticketFolder.value?.requiredSeconds;
  if (required) return Math.ceil(required / 60);
  const t = economy.value?.tickets;
  return t?.enabled ? t.minutes : null;
});
const daysLeft = (e: FolderEntry) => makeupDaysLeft(e.end, ticketFolder.value?.makeupDays, props.nowSec);
const shortDay = (date: string) => date.slice(5).replace("-", ".");
const weekday = (date: string) => WEEKDAY_NAMES[weekdayOfDateKey(date)];

/** Each ticket's own slant, from its id, so it keeps it as others come and go. */
const TILTS = [-1.4, 0.9, -0.5, 1.2, -1, 0.6, -0.8, 1.4];
function tilt(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `${TILTS[h % TILTS.length]}deg`;
}

/** The make-up list is open. */
const owedOpen = ref(false);
watch(monthKey, () => (owedOpen.value = false));

/** The ticket sought from outside the folder: it stands straight, lifts and glows a moment. The one under the pointer
 *  only stands straight and lifts (CSS), so a ticket that comes in under the pointer does not take the mark. */
const lit = ref("");
const rows = new Map<string, HTMLElement>();
function rowRef(id: string, el: Element | ComponentPublicInstance | null): void {
  if (el instanceof HTMLElement) rows.set(id, el);
  else rows.delete(id);
}
/** A ticket asked for from outside the folder is lit a moment once it is in view; without motion it jumps there and
 *  the mark stays a little longer, with no slide. */
const SEEK_LIT_MS = 1600;
const SEEK_LIT_CALM_MS = 3000;
let litTimer: ReturnType<typeof setTimeout> | undefined;
function bring(id: string): void {
  clearTimeout(litTimer);
  lit.value = id;
  rows.get(id)?.scrollIntoView({ block: "nearest", behavior: reducedMotion.value ? "auto" : "smooth" });
  litTimer = setTimeout(() => {
    if (lit.value === id) lit.value = "";
  }, reducedMotion.value ? SEEK_LIT_CALM_MS : SEEK_LIT_MS);
}
/** Brings a ticket of the month into view: one to make up for opens the make-up list first. */
async function show(entry: FolderEntry): Promise<void> {
  if (entry.state === "makeup" && !owedOpen.value) {
    owedOpen.value = true;
    await nextTick();
  }
  bring(entry.id);
}
const shownEntry = (e: FolderEntry) => e.state !== "missed";
// The ticket of a schedule card's 可补票 tag, or of a day pressed on the small calendar in another month: the folder may
// come in, or its tickets be read or turn to that month, after it is asked for.
let sought = 0;
function trySeek(): boolean {
  const seek = props.seek;
  if (!seek || seek.n === sought) return false;
  const entry = props.entries.find((e) => shownEntry(e) && (seek.id ? e.id === seek.id : e.date === seek.date));
  if (!entry) return false;
  sought = seek.n;
  void show(entry);
  return true;
}
/** A day of the small calendar pressed while the folder is showing: its first ticket held, else the first to make up
 *  for, is brought into view. False when the folder has neither of that day. */
function seekDay(date: string): boolean {
  const entry = held.value.find((e) => e.date === date) ?? owed.value.find((e) => e.date === date);
  if (!entry) return false;
  void show(entry);
  return true;
}
defineExpose({ seekDay });

/** The end of the album: the month on now opens at its newest tickets and the ones being earned. */
const end = ref<HTMLElement | null>(null);
onMounted(() => {
  if (trySeek()) return;
  if (!toScheduleDateKey(props.nowSec, settings.scheduleZone).startsWith(monthKey.value)) return;
  end.value?.scrollIntoView({ block: "nearest" });
});
watch(() => [props.seek, props.entries] as const, () => void trySeek(), { flush: "post" });

/** Tickets that came in while the album is open (earned, or made up for): they drop into their place. */
const LANDING_MS = 900;
const landing = ref(new Set<string>());
let landingTimer: ReturnType<typeof setTimeout> | undefined;
watch(() => ticketFolder.value?.tickets, (now, before) => {
  if (!before || !now) return;
  const was = new Set(before.map((t) => t.eventId));
  const fresh = now.filter((t) => !was.has(t.eventId)).map((t) => t.eventId);
  if (!fresh.length) return;
  landing.value = new Set(fresh);
  clearTimeout(landingTimer);
  landingTimer = setTimeout(() => (landing.value = new Set()), LANDING_MS);
});

onBeforeUnmount(() => {
  clearTimeout(litTimer);
  clearTimeout(landingTimer);
});
</script>

<template>
  <section v-if="ticketsEnabled" class="folder" :class="{ calm: reducedMotion }">
    <p v-if="ticketsError" class="state" role="status">
      {{ ticketsError }}
      <button type="button" class="ui-btn small" @click="loadTicketFolder">重试</button>
    </p>
    <p v-else-if="!ticketFolder && ticketsLoading" class="ui-empty">加载中…</p>
    <p v-else-if="ticketFolder && !held.length && !watching.length" class="state empty">
      <Icon name="tv" :size="16" />
      <span>直播时桌宠在线{{ minutes ? ` ${minutes} 分钟` : "" }}可获得该场直播的纪念票根</span>
    </p>

    <ol v-if="held.length || watching.length" class="album" :aria-label="`${month}月的票根`">
      <li
        v-for="e in held" :key="e.id" :ref="(el) => rowRef(e.id, el)" class="cell"
        :class="[shapeOf(e), { lit: lit === e.id, landing: landing.has(e.id) }]" :style="{ '--tilt': tilt(e.id) }"
      >
        <FolderTicket
          :type="typeOf(e)" :kind="kindOf(e)" :title="e.title" :members="e.members" :date="e.date"
          :watched="e.ticket?.watchedSeconds ?? 0" :made-up="!!e.ticket?.makeup"
        />
      </li>
      <li v-for="w in watching" :key="`on-${w.entry.id}`" class="cell live" :class="shapeOf(w.entry)">
        <WatchingTicket :entry="w.entry" :type="typeOf(w.entry)" :kind="w.entry.label" :progress="w.progress" :active="pageActive" />
      </li>
    </ol>

    <section v-if="owed.length" class="owed">
      <button
        type="button" class="ui-btn owed-key" :class="{ on: owedOpen }" :aria-expanded="owedOpen"
        @click="owedOpen = !owedOpen"
      >
        <Icon name="ticket" :size="14" />
        <span>这个月还能补 <b>{{ owed.length }}</b> 场</span>
        <Icon name="down" :size="12" class="chev" />
      </button>
      <ul v-if="owedOpen" class="owed-list">
        <li v-for="e in owed" :key="e.id" :ref="(el) => rowRef(e.id, el)" :class="{ lit: lit === e.id }">
          <span class="o-when"><b>{{ shortDay(e.date) }}</b><small>{{ weekday(e.date) }}</small></span>
          <span class="o-what">
            <small>{{ [kindOf(e), names(e)].filter(Boolean).join(" · ") }}</small>
            <span class="o-title" :title="e.title">{{ e.title }}</span>
          </span>
          <span v-if="daysLeft(e)" class="o-left">剩 {{ daysLeft(e) }} 天</span>
          <button
            type="button" class="ui-btn small primary o-make" :disabled="ticketBuying || ticketsLoading"
            :aria-label="`补票：${e.title}`" @click="e.offer && emit('makeup', e.offer)"
          >
            补票<small v-if="e.offer"><Icon name="shard" :size="10" />{{ e.offer.price }}</small>
          </button>
        </li>
      </ul>
    </section>
    <p v-if="ticketBuyError" class="ui-error" role="alert">{{ ticketBuyError }}</p>
    <i ref="end" class="end" aria-hidden="true"></i>
  </section>
</template>

<style scoped>
.folder {
  display: grid;
  gap: 16px;
  color: var(--ink);
}
ol,
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
/* ---- The album: tickets three to a row straight on the page, each askew, straight and lifted under the pointer. */
.album {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-auto-flow: row dense;
  gap: 18px 14px;
  padding: 6px 4px 2px;
}
.cell {
  rotate: var(--tilt, 0deg);
  filter: drop-shadow(0 1px 1px rgba(var(--shadow-rgb), 0.1)) drop-shadow(0 6px 9px rgba(var(--shadow-rgb), 0.09));
  scroll-margin: 14px;
  transition: rotate var(--dur-fast) var(--ease-out), translate var(--dur-fast) var(--ease-out),
    filter var(--dur-fast) var(--ease-out);
}
.cell.crew {
  grid-column: span 2;
  rotate: calc(var(--tilt, 0deg) / 2);
}
.cell.gala {
  grid-column: 1 / -1;
  rotate: 0deg;
}
.cell:hover,
.cell.lit {
  rotate: 0deg;
  translate: 0 -3px;
}
/* Sought from outside the folder: picked, so it glows in coral. */
.cell.lit {
  filter: drop-shadow(0 1px 1px rgba(var(--shadow-rgb), 0.1)) drop-shadow(0 0 6px rgba(var(--c-500-rgb), 0.75));
}
:root[data-theme="circus"] .cell {
  filter: drop-shadow(0 1px 1px rgba(var(--c-900-rgb), 0.14)) drop-shadow(0 6px 10px rgba(var(--c-900-rgb), 0.12));
}
:root[data-theme="circus"] .cell.lit {
  filter: drop-shadow(0 1px 1px rgba(var(--c-900-rgb), 0.16)) drop-shadow(0 0 7px color-mix(in srgb, var(--c-700) 70%, transparent));
}
.cell.live {
  rotate: 0deg;
  translate: none;
  filter: none;
}
.cell.landing {
  animation: land 560ms var(--ease-out) both;
}
@keyframes land {
  from {
    opacity: 0;
    translate: 0 -22px;
    rotate: calc(var(--tilt, 0deg) * 5);
    scale: 1.06;
  }
}
/* ---- How many can still be made up for: one key, and under it their list. */
.owed {
  display: grid;
  gap: 8px;
}
.owed-key {
  justify-content: flex-start;
  width: 100%;
  gap: 7px;
}
.owed-key b {
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--key-detail, var(--coral-ink));
}
.owed-key .chev {
  margin-left: auto;
  transition: rotate var(--dur-fast) var(--ease-out);
}
.owed-key.on .chev {
  rotate: 180deg;
}
.owed-list {
  display: grid;
  gap: 2px;
  padding: 6px;
  border-radius: var(--radius-l);
  background: var(--c-100);
  --paper: 1;
}
.owed-list > li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 8px 8px 8px 10px;
  border-radius: var(--radius-m);
  scroll-margin: 14px;
  transition: background var(--dur-fast) var(--ease-out);
}
.owed-list > li.lit {
  background: var(--surface);
}
.o-when {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  min-width: 40px;
}
.o-when b {
  font: 800 var(--fs-strong)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
}
.o-when small,
.o-what small {
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-3);
}
.o-what {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.o-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 var(--fs-body)/1.25 var(--font);
}
.o-left {
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-2);
  white-space: nowrap;
}
.o-make {
  gap: 3px;
}
.o-make small {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  font: 800 var(--fs-caption)/1 var(--font-latin);
}
.calm .cell,
.calm .owed-key .chev,
.calm .owed-list > li {
  transition: none;
}
.calm .cell.landing {
  animation: none;
}
.state {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--ink-2);
  font: 700 var(--fs-body)/1.4 var(--font);
}
.state.empty {
  justify-content: center;
  padding: 22px 12px;
  border-radius: var(--radius-l);
  background: var(--c-100);
  --paper: 1;
}
.end {
  display: block;
  height: 1px;
  margin-top: -16px;
}
</style>
