<script setup lang="ts">
// The save's live tickets (票夹) for the month the calendar is on. Every member broadcast of the month that is over is
// a ticket here, the newest first (folder.ts): held, a solid ticket with its number; missed but still to make up for,
// a dashed one with the 补票 key; missed for good, a faint one. At the top the month as a record, a groove for each of
// those tickets in the same order, from twelve o'clock clockwise: pointing at a groove lights its ticket, pointing at
// a ticket lights its groove. Beside it how many of them the save holds, and once it holds them all, a 全勤 tag. Above
// the record, how a ticket is had (TicketFlow.vue), and over that each broadcast on now whose ticket is being earned
// (WatchingTicket.vue). Make-up happens here only: the schedule's cards and the small calendar bring a ticket of the
// list into view (`seek`, `seekDay`). Nobody else sees any of it.
import { computed, onBeforeUnmount, ref, watch, type ComponentPublicInstance } from "vue";
import type { CalendarEventItem } from "../../calendar/types";
import type { TicketMakeupOffer } from "../../net/api";
import { economy } from "../../stores/economy";
import { liveCalendar } from "../../stores/liveCalendar";
import { liveServerNowMs } from "../../stores/liveCalendarClock";
import { settings } from "../../stores/settings";
import {
  loadTicketFolder, ticketBuyError, ticketBuying, ticketFolder, ticketMemberColor, ticketMemberName, ticketMembers,
  ticketProgress, ticketsEnabled, ticketsError, ticketsLoading, ticketTypeLabels,
} from "../../stores/tickets";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import { GROUP_COLORS, isGroupStream } from "../schedule/scheduleView";
import { folderEntries, folderSince, grooveArcs, ticketNumbers, watchingEntries, type FolderEntry } from "./folder";
import FolderTicket from "./FolderTicket.vue";
import TicketFlow from "./TicketFlow.vue";
import WatchingTicket from "./WatchingTicket.vue";

const props = defineProps<{
  /** The month the calendar is on. */
  year: number;
  month: number;
  /** The schedule's broadcasts the calendar has, the month among them. */
  events: readonly CalendarEventItem[];
  nowSec: number;
  /** The page is in sight: the progress of a ticket being earned counts on only then. */
  pageActive: boolean;
  /** A ticket to bring into view and light once it is in the list, by its id or as the first of a day; a new `n` asks
   *  again. */
  seek?: { id?: string; date?: string; n: number } | null;
}>();
const emit = defineEmits<{ makeup: [offer: TicketMakeupOffer]; day: [date: string] }>();

const monthKey = computed(() => `${props.year}-${String(props.month).padStart(2, "0")}`);
const tickets = computed(() => ticketFolder.value?.tickets ?? []);
const offers = computed(() => ticketFolder.value?.makeupOffers ?? []);
const numbers = computed(() => ticketNumbers(tickets.value, settings.scheduleZone));
const since = computed(() => folderSince({ tickets: tickets.value, offers: offers.value, zone: settings.scheduleZone }));
/** The folder's tickets, the newest first; the record's grooves are the same list. */
const list = computed(() => folderEntries({
  events: props.events, tickets: tickets.value, offers: offers.value, monthKey: monthKey.value, nowSec: props.nowSec,
  zone: settings.scheduleZone,
}));
const have = computed(() => list.value.filter((e) => e.state === "held").length);
const owing = computed(() => list.value.filter((e) => e.state === "makeup").length);
/** Every ticket of the month is held. */
const full = computed(() => list.value.length > 0 && have.value === list.value.length);
const watched = computed(() => list.value.reduce((n, e) => n + (e.ticket?.watchedSeconds ?? 0), 0));

const kindOf = (e: FolderEntry) => e.ticket ? ticketTypeLabels[e.ticket.type] : e.offer ? ticketTypeLabels[e.offer.type] : e.label;
const names = (e: Pick<FolderEntry, "members">) => e.members.map(ticketMemberName).join(" · ");

/** The broadcasts on now whose tickets are being earned, while the desk is online. */
const watching = computed(() => watchingEntries({
  watching: ticketFolder.value?.watching ?? [], events: props.events, tickets: tickets.value, nowSec: props.nowSec,
  zone: settings.scheduleZone,
}).flatMap((entry) => {
  const progress = ticketProgress.value.get(entry.id);
  return progress ? [{ entry, progress }] : [];
}));

/** How a ticket is had: the minutes from the server, the make-up terms when it sends them. An older server without the
 *  terms has the price on its offers. */
const minutes = computed(() => {
  const required = ticketFolder.value?.requiredSeconds;
  if (required) return Math.ceil(required / 60);
  const t = economy.value?.tickets;
  return t?.enabled ? t.minutes : null;
});
const makeupPrice = computed(() => ticketFolder.value?.makeupPrice ?? offers.value[0]?.price);
const makeupDays = computed(() => ticketFolder.value?.makeupDays);

// ---------------------------------------------------------------- the record
const R = 47;
const C = 60;
const point = (deg: number, r = R) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return `${(C + r * Math.cos(a)).toFixed(2)} ${(C + r * Math.sin(a)).toFixed(2)}`;
};
const arc = (from: number, to: number) => `M ${point(from)} A ${R} ${R} 0 ${to - from > 180 ? 1 : 0} 1 ${point(to)}`;
/** A held ticket's groove is split among its members' colours: a group stream's are A-SOUL's three members'. */
const grooveColours = (e: FolderEntry): readonly string[] =>
  isGroupStream(e.members) ? GROUP_COLORS : e.members.map(ticketMemberColor);
const grooves = computed(() => grooveArcs(list.value, grooveColours).map((g) => ({
  ...g, d: g.whole ? `M ${point(0)} A ${R} ${R} 0 1 1 ${point(359.99)}` : arc(g.from, g.to),
})));

/** The ticket pointed at, on the record or in the list: both light. */
const lit = ref("");
const rows = new Map<string, HTMLElement>();
function rowRef(id: string, el: Element | ComponentPublicInstance | null): void {
  if (el instanceof HTMLElement) rows.set(id, el);
  else rows.delete(id);
}
/** From the record: the ticket is brought into view under it. */
function pointGroove(id: string): void {
  clearTimeout(litTimer);
  lit.value = id;
  rows.get(id)?.scrollIntoView({ block: "nearest", behavior: reducedMotion.value ? "auto" : "smooth" });
}

/** A ticket asked for from outside the folder is lit a moment once it is in view; without motion it jumps there and
 *  the mark stays a little longer, with no slide. */
const SEEK_LIT_MS = 1600;
const SEEK_LIT_CALM_MS = 3000;
let litTimer: ReturnType<typeof setTimeout> | undefined;
function bring(id: string): void {
  pointGroove(id);
  litTimer = setTimeout(() => {
    if (lit.value === id) lit.value = "";
  }, reducedMotion.value ? SEEK_LIT_CALM_MS : SEEK_LIT_MS);
}
// The ticket of a schedule card's 可补票 tag, or of a day pressed on the small calendar in another month: the folder may
// come in, or its list be read or turn to that month, after it is asked for.
let sought = 0;
watch([() => props.seek, list], ([seek, entries]) => {
  if (!seek || seek.n === sought) return;
  const id = seek.id ?? entries.find((e) => e.date === seek.date)?.id;
  if (!id || !rows.has(id)) return;
  sought = seek.n;
  bring(id);
}, { immediate: true, flush: "post" });
/** A day of the small calendar pressed while the folder is showing: its first ticket in the list is brought into view.
 *  False when the folder has no ticket of that day. */
function seekDay(date: string): boolean {
  const first = list.value.find((e) => e.date === date);
  if (!first) return false;
  bring(first.id);
  return true;
}
defineExpose({ seekDay });

const year = computed(() => ticketMembers.map((id) => ({
  id, name: ticketMemberName(id), color: ticketMemberColor(id), n: ticketFolder.value?.yearCounts[id] ?? 0,
})));
const yearMost = computed(() => Math.max(1, ...year.value.map((m) => m.n)));
/** How long it stayed: 1:05 for an hour and five minutes, 42' under an hour. */
function stay(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")}` : `${m}'`;
}

/** The ticket just made up for: it is stamped as it comes in. */
const stamped = ref("");
watch(() => ticketFolder.value?.tickets, (now, before) => {
  const was = new Set((before ?? []).map((t) => t.eventId));
  const fresh = (now ?? []).find((t) => t.makeup && !was.has(t.eventId));
  stamped.value = before && fresh ? fresh.eventId : "";
});

// ---------------------------------------------------------------- the record's place
/** The record stays put above the list (sticky); its height keeps a ticket brought into view clear of it. */
const top = ref<HTMLElement | null>(null);
const topHeight = ref(0);
let sizer: ResizeObserver | undefined;
watch(top, (el) => {
  sizer?.disconnect();
  if (!el || typeof ResizeObserver === "undefined") return;
  sizer = new ResizeObserver(() => (topHeight.value = el.offsetHeight));
  sizer.observe(el);
});

/** A broadcast that ends while the folder is open becomes a missed one to make up for two minutes later (the server's
 *  MAKEUP_DELAY_SECONDS), with no ticket or save changing to reload the folder: it is read again then. */
const MAKEUP_OPENS_MS = 125_000;
const REREAD_AT_MOST_MS = 6 * 3600_000;
let reread: ReturnType<typeof setTimeout> | undefined;
function planReread(): void {
  clearTimeout(reread);
  const now = liveServerNowMs();
  const next = Math.min(...(liveCalendar.value.snapshot?.events ?? [])
    .filter((ev) => ev.kind === "live" && ev.status !== "cancelled" && !ev.allDay && ev.endAt != null)
    .map((ev) => ev.endAt! * 1000 + MAKEUP_OPENS_MS)
    .filter((at) => at > now));
  if (!Number.isFinite(next)) return;
  reread = setTimeout(() => {
    void loadTicketFolder();
    planReread();
  }, Math.min(next - now, REREAD_AT_MOST_MS));
}
watch(() => liveCalendar.value.snapshot, planReread, { immediate: true });
onBeforeUnmount(() => {
  clearTimeout(reread);
  clearTimeout(litTimer);
  sizer?.disconnect();
});
</script>

<template>
  <section v-if="ticketsEnabled" class="folder" :class="{ calm: reducedMotion }" :style="{ '--top-h': `${topHeight}px` }">
    <ul v-if="watching.length" class="on-now">
      <li v-for="w in watching" :key="w.entry.id">
        <WatchingTicket
          :entry="w.entry" :kind="w.entry.label" :names="names(w.entry)" :progress="w.progress" :active="pageActive"
        />
      </li>
    </ul>
    <TicketFlow v-if="minutes" :minutes="minutes" :days="makeupDays" :price="makeupPrice" />

    <div ref="top" class="top">
      <header class="record" :class="{ full }">
        <svg class="disc" viewBox="0 0 120 120" role="img" :aria-label="`${month}月 ${have}/${list.length} 场`">
          <circle class="vinyl" :cx="C" :cy="C" r="58" />
          <circle v-for="r in [54, 40, 36]" :key="r" class="groove-line" :cx="C" :cy="C" :r="r" />
          <path
            v-for="g in grooves" :key="g.key" class="groove" :class="[g.state, { lit: lit === g.id }]" :d="g.d"
            :style="g.colour ? { stroke: g.colour } : undefined" @pointerenter="pointGroove(g.id)" @pointerleave="lit = ''"
            @click="emit('day', list[g.index]!.date)"
          />
          <circle class="label" :cx="C" :cy="C" r="27" />
          <text class="label-n" :x="C" :y="C + 3" text-anchor="middle">{{ month }}</text>
          <text class="label-u" :x="C" :y="C + 15" text-anchor="middle">月</text>
        </svg>
        <div class="facts">
          <p class="score"><b>{{ have }}</b><i>/ {{ list.length }} 场</i><em v-if="full" class="ui-tag all-in">全勤</em></p>
          <p class="subs">
            <span><Icon name="clock" :size="13" />{{ stay(watched) }}</span>
            <span v-if="owing" class="owing"><Icon name="ticket" :size="13" />待补 {{ owing }}</span>
          </p>
          <ul class="year" aria-label="今年陪看">
            <li v-for="m in year" :key="m.id" :class="{ none: !m.n }" :style="{ '--member': m.color, '--part': m.n / yearMost }">
              <span class="who">{{ m.name }}</span><i aria-hidden="true"></i><b>{{ m.n }}</b>
            </li>
          </ul>
        </div>
      </header>
    </div>

    <p v-if="ticketsError" class="state" role="status">
      {{ ticketsError }}
      <button type="button" class="ui-btn small" @click="loadTicketFolder">重试</button>
    </p>
    <p v-else-if="!ticketFolder && ticketsLoading" class="ui-empty">加载中…</p>
    <p v-else-if="ticketFolder && !list.length" class="state empty">
      <Icon name="tv" :size="16" />{{ since ? "这个月还没有票根" : "还没有票根" }}
    </p>
    <p v-if="ticketBuyError" class="ui-error" role="alert">{{ ticketBuyError }}</p>

    <ul class="stubs">
      <li
        v-for="e in list" :key="e.id" :ref="(el) => rowRef(e.id, el)" :class="{ lit: lit === e.id }"
        @pointerenter="lit = e.id" @pointerleave="lit = ''"
      >
        <FolderTicket
          :state="e.state" :kind="kindOf(e)" :names="names(e)" :title="e.title" :members="e.members" :date="e.date"
          :watched="e.ticket?.watchedSeconds" :no="numbers.get(e.id)" :stamped="!!e.ticket?.makeup"
          :landing="stamped === e.id" :price="e.offer?.price" :busy="ticketBuying || ticketsLoading"
          @makeup="e.offer && emit('makeup', e.offer)"
        />
      </li>
    </ul>
  </section>
</template>

<style scoped>
.folder {
  display: grid;
  gap: 14px;
  color: var(--ink);
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
/* The record stays at the top of the scrolling view while the tickets go by under it, so the groove pointed at stays
 * under the pointer as its ticket is brought into view. The tickets being watched and the steps above it scroll away. */
.top {
  position: sticky;
  top: 0;
  z-index: 2;
}
/* The page's ground behind the record, over the scroll view's top padding and round its corners: tickets scrolled
 * under it do not show above it or at its corners. */
.top::before {
  content: "";
  position: absolute;
  inset: -6px 0 0;
  z-index: -1;
  background: var(--c-50);
}
/* ---- The month as a record: grooves for its tickets round a label with the month on it, what it has beside. */
.record {
  position: relative;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 14px 18px 14px 14px;
  border-radius: var(--radius-l);
  background:
    radial-gradient(120% 160% at 0 0, color-mix(in srgb, var(--c-100) 80%, transparent), transparent 55%),
    var(--surface);
  --paper: 1;
  box-shadow: var(--shadow-paper);
}
.disc {
  flex: none;
  width: 132px;
  height: 132px;
  overflow: visible;
}
.vinyl {
  fill: #1d1722;
}
.groove-line {
  fill: none;
  stroke: rgb(255 255 255 / 0.06);
  stroke-width: 0.8;
}
.groove {
  fill: none;
  stroke-width: 11;
  stroke-linecap: butt;
  cursor: pointer;
  transition: stroke-width var(--dur-fast), opacity var(--dur-fast);
}
.groove.held {
  filter: drop-shadow(0 0 2px rgb(255 255 255 / 0.25));
}
.groove.makeup {
  stroke: #ff8f6b;
  stroke-dasharray: 2.4 2;
  animation: owed 1.8s var(--ease-in-out) infinite;
}
.groove.missed {
  stroke: rgb(255 255 255 / 0.14);
}
.groove.lit {
  stroke-width: 14;
}
.groove.missed.lit {
  stroke: rgb(255 255 255 / 0.3);
}
@keyframes owed {
  50% { opacity: 0.45; }
}
.label {
  fill: var(--c-500);
}
.label-n {
  fill: #fff;
  font: 800 19px/1 var(--font-latin);
}
.label-u {
  fill: rgb(255 255 255 / 0.85);
  font: 800 7px/1 var(--font);
}
.facts {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.score {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0;
}
.score b {
  font: 800 40px/0.9 var(--font-latin);
  color: var(--coral-ink);
  font-variant-numeric: tabular-nums;
}
.score i {
  font: 800 var(--fs-strong)/1 var(--font);
  font-style: normal;
  color: var(--ink-3);
}
.subs {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin: 0;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--ink-2);
}
.subs span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.subs .owing {
  color: var(--coral-ink);
  font-family: var(--font);
}
/* This year's count of each member's broadcasts, as a bar each against the most. */
.year {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px 12px;
}
.year li {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 6px;
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-2);
}
.year i {
  height: 5px;
  border-radius: 3px;
  background: linear-gradient(90deg, var(--member) calc(var(--part) * 100%), var(--c-100) 0);
  --paper: 1;
}
.year b {
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.year li.none {
  opacity: 0.55;
}
/* Every ticket of the month is held: a tag after the score, as the other tags are. */
.all-in {
  align-self: center;
  margin-left: 4px;
  --tag-fg: #fff;
  animation: all-in 360ms var(--ease-pop) both;
}
@keyframes all-in {
  from { opacity: 0; scale: 0.6; }
}
.calm .groove,
.calm .all-in {
  animation: none;
}
.stubs,
.on-now {
  display: grid;
  gap: 10px;
}
.stubs > li {
  border-radius: var(--radius-l);
  scroll-margin-top: calc(var(--top-h, 0px) + 12px);
  scroll-margin-bottom: 12px;
  transition: transform var(--dur-fast) var(--ease-out);
}
.stubs > li.lit {
  transform: translateX(-4px);
}
.stubs > li :deep(.band) {
  transition: width var(--dur-fast) var(--ease-out);
}
.stubs > li.lit :deep(.band) {
  width: 11px;
}
.calm .stubs > li,
.calm .stubs > li :deep(.band) {
  transition: none;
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
  background: var(--c-50);
  --paper: 1;
}
</style>
