<script setup lang="ts">
// The save's live tickets (票夹) for the month the calendar is on. At the top, the month as a record: a groove for every
// broadcast of the month, in the order they came, filled in its members' colours where the save stayed with it, dashed
// where it can still be made up for (补票), dark where it was missed, faint where it is still to come; in the middle how
// many it has of those that are over, and once it has them all, 全勤. Under it the tickets of the month, the newest
// first, as stubs of concert tickets numbered from the save's first; a missed broadcast lies among them as the empty
// place of its ticket, with the key to make up for it while that can be done. Nobody else sees any of it.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { liveTitle } from "../../calendar/title";
import type { CalendarEventItem } from "../../calendar/types";
import { toScheduleDateKey } from "../../calendar/time";
import type { LiveTicket, LiveTicketMember, TicketMakeupOffer } from "../../net/api";
import { liveCalendar } from "../../stores/liveCalendar";
import { liveServerNowMs } from "../../stores/liveCalendarClock";
import { settings } from "../../stores/settings";
import {
  loadTicketFolder, ticketBuyError, ticketBuying, ticketDate, ticketFolder, ticketMemberColor, ticketMemberName, ticketMembers,
  ticketsEnabled, ticketsError, ticketsLoading, ticketTypeLabels,
} from "../../stores/tickets";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import { getTicketState, resolveMemberStripe, WEEKDAY_NAMES, weekdayOfDateKey } from "../schedule/scheduleView";

const props = defineProps<{
  /** The month the calendar is on. */
  year: number;
  month: number;
  /** The schedule's broadcasts the calendar has, the month among them. */
  events: readonly CalendarEventItem[];
  nowSec: number;
}>();
const emit = defineEmits<{ makeup: [offer: TicketMakeupOffer]; day: [date: string] }>();

const monthKey = computed(() => `${props.year}-${String(props.month).padStart(2, "0")}`);
const tickets = computed(() => ticketFolder.value?.tickets ?? []);
const offers = computed(() => ticketFolder.value?.makeupOffers ?? []);
/** Each earned ticket's number: the first one the save got is 1. */
const numbers = computed(() => {
  const earned = [...tickets.value].sort((a, b) => ticketDate(a).localeCompare(ticketDate(b)) || a.earnedAt - b.earnedAt);
  return new Map(earned.map((t, i) => [t.eventId, i + 1]));
});
/** The save's tickets begin with the first broadcast it has a ticket of or could make up for: before it, a broadcast is
 *  nobody's to have missed. */
const since = computed(() => [...tickets.value, ...offers.value].map(ticketDate).sort()[0] ?? "");

type Place = "got" | "makeup" | "missed" | "live" | "later";
interface Entry {
  id: string;
  date: string;
  start: number;
  title: string;
  members: LiveTicketMember[];
  kind: string;
  place: Place;
  ticket?: LiveTicket;
  offer?: TicketMakeupOffer;
}
const isMember = (id: string): id is LiveTicketMember => (ticketMembers as readonly string[]).includes(id);
/** The month's broadcasts that give tickets (the server's tickets.ticket_event), and the save's tickets of the month the
 *  schedule no longer has. */
const entries = computed<Entry[]>(() => {
  const got = new Map(tickets.value.map((t) => [t.eventId, t]));
  const owed = new Map(offers.value.map((t) => [t.eventId, t]));
  const out = new Map<string, Entry>();
  if (since.value) {
    for (const ev of props.events) {
      const members = ev.memberIds.filter(isMember);
      if (ev.kind !== "live" || ev.status === "cancelled" || ev.allDay || ev.startAt == null || !members.length) continue;
      const date = toScheduleDateKey(ev.startAt, settings.scheduleZone);
      if (!date.startsWith(monthKey.value) || date < since.value) continue;
      const state = getTicketState(ev, props.nowSec, settings.scheduleZone);
      const ticket = got.get(ev.id), offer = owed.get(ev.id);
      out.set(ev.id, {
        id: ev.id, date, start: ev.startAt, title: liveTitle(ev.title, ev.label), members, kind: ev.label ?? "", ticket, offer,
        place: ticket ? "got" : offer ? "makeup" : state === "live" ? "live" : state === "ended" ? "missed" : "later",
      });
    }
  }
  for (const t of [...tickets.value, ...offers.value]) {
    const date = ticketDate(t);
    if (out.has(t.eventId) || !date.startsWith(monthKey.value)) continue;
    const ticket = got.get(t.eventId), offer = owed.get(t.eventId);
    out.set(t.eventId, {
      id: t.eventId, date, start: t.startAt ?? 0, title: liveTitle(t.title), members: t.memberIds, kind: ticketTypeLabels[t.type],
      ticket, offer, place: ticket ? "got" : "makeup",
    });
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
});
const over = computed(() => entries.value.filter((e) => e.place !== "later" && e.place !== "live"));
const have = computed(() => over.value.filter((e) => e.place === "got").length);
const owing = computed(() => over.value.filter((e) => e.place === "makeup").length);
/** Every broadcast of the month that is over has its ticket. */
const full = computed(() => over.value.length > 0 && have.value === over.value.length);
const watched = computed(() => over.value.reduce((n, e) => n + (e.ticket?.watchedSeconds ?? 0), 0));
/** The tickets and the empty places, the newest first; broadcasts still to come only on the record. */
const wall = computed(() => entries.value.filter((e) => e.place !== "later").reverse());

// ---------------------------------------------------------------- the record
const R = 47;
const C = 60;
const point = (deg: number, r = R) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return `${(C + r * Math.cos(a)).toFixed(2)} ${(C + r * Math.sin(a)).toFixed(2)}`;
};
const arc = (from: number, to: number) => `M ${point(from)} A ${R} ${R} 0 ${to - from > 180 ? 1 : 0} 1 ${point(to)}`;
/** A groove a broadcast, split among its members' colours; a little gap between two. */
const grooves = computed(() => {
  const list = entries.value, n = list.length;
  if (!n) return [];
  const step = 360 / n, gap = n > 1 ? Math.min(4, step * 0.18) : 0;
  return list.flatMap((e, i) => {
    const a0 = i * step + gap / 2, span = step - gap;
    const colours = e.place === "got" || e.place === "live" ? e.members.map(ticketMemberColor) : [""];
    const part = span / colours.length;
    return colours.map((colour, k) => ({
      key: `${e.id}-${k}`, id: e.id, date: e.date, place: e.place, colour,
      d: n === 1 && colours.length === 1 ? `M ${point(0)} A ${R} ${R} 0 1 1 ${point(359.99)}` : arc(a0 + k * part, a0 + (k + 1) * part),
    }));
  });
});
/** The groove pointed at, and the ticket it is. */
const lit = ref("");
const year = computed(() => ticketMembers.map((id) => ({
  id, name: ticketMemberName(id), color: ticketMemberColor(id), n: ticketFolder.value?.yearCounts[id] ?? 0,
})));
const yearMost = computed(() => Math.max(1, ...year.value.map((m) => m.n)));

const day = (date: string) => date.slice(5).replace("-", ".");
const weekday = (date: string) => WEEKDAY_NAMES[weekdayOfDateKey(date)];
const names = (e: Entry) => e.members.map(ticketMemberName).join(" · ");
/** How long it stayed, as the stub has it: 1:05 for an hour and five minutes, 42' under an hour. */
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
onBeforeUnmount(() => clearTimeout(reread));
</script>

<template>
  <section v-if="ticketsEnabled" class="folder" :class="{ calm: reducedMotion }">
    <header class="record" :class="{ full }">
      <svg class="disc" viewBox="0 0 120 120" role="img" :aria-label="`${month}月 ${have}/${over.length} 场`">
        <circle class="vinyl" :cx="C" :cy="C" r="58" />
        <circle v-for="r in [54, 40, 36]" :key="r" class="groove-line" :cx="C" :cy="C" :r="r" />
        <path
          v-for="g in grooves" :key="g.key" class="groove" :class="[g.place, { lit: lit === g.id }]" :d="g.d"
          :style="g.colour ? { stroke: g.colour } : undefined" @pointerenter="lit = g.id" @pointerleave="lit = ''"
          @click="emit('day', g.date)"
        />
        <circle class="label" :cx="C" :cy="C" r="27" />
        <text class="label-n" :x="C" :y="C + 3" text-anchor="middle">{{ month }}</text>
        <text class="label-u" :x="C" :y="C + 15" text-anchor="middle">月</text>
      </svg>
      <div class="facts">
        <p class="score"><b>{{ have }}</b><i>/ {{ over.length }} 场</i></p>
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
      <span v-if="full" class="all-in" aria-label="全勤">全勤</span>
    </header>

    <p v-if="ticketsError" class="state" role="status">
      {{ ticketsError }}
      <button type="button" class="ui-btn small" @click="loadTicketFolder">重试</button>
    </p>
    <p v-else-if="!ticketFolder && ticketsLoading" class="ui-empty">加载中…</p>
    <p v-else-if="ticketFolder && !wall.length" class="state empty">
      <Icon name="tv" :size="16" />{{ since ? "这个月还没有票根" : "直播时开着桌宠，就能拿到票根" }}
    </p>
    <p v-if="ticketBuyError" class="ui-error" role="alert">{{ ticketBuyError }}</p>

    <ul class="stubs">
      <li v-for="e in wall" :key="e.id" :class="{ lit: lit === e.id }" @pointerenter="lit = e.id" @pointerleave="lit = ''">
        <article
          v-if="e.ticket" class="stub-card" :class="{ makeup: e.ticket.makeup, landing: stamped === e.id }"
          :style="{ '--band': resolveMemberStripe(e.members, false) }"
        >
          <i class="band" aria-hidden="true"></i>
          <div class="face">
            <p class="meta"><span class="kind">{{ ticketTypeLabels[e.ticket.type] }}</span><span class="who">{{ names(e) }}</span></p>
            <h5 class="title" :title="e.title">{{ e.title }}</h5>
          </div>
          <i class="perf" aria-hidden="true"></i>
          <div class="stub">
            <b class="day">{{ day(e.date) }}</b>
            <span class="weekday">{{ weekday(e.date) }}</span>
            <span class="stay" :title="`陪看 ${stay(e.ticket.watchedSeconds)}`"><Icon name="clock" :size="10" />{{ stay(e.ticket.watchedSeconds) }}</span>
          </div>
          <span class="no">NO.{{ String(numbers.get(e.id) ?? 0).padStart(3, "0") }}</span>
          <span v-if="e.ticket.makeup" class="stamp" aria-label="补票">补票</span>
        </article>
        <button
          v-else-if="e.offer" type="button" class="stub-card empty owed" :disabled="ticketBuying || ticketsLoading"
          :aria-label="`补票：${e.title}`" @click="emit('makeup', e.offer)"
        >
          <span class="face">
            <span class="meta"><span class="kind">{{ ticketTypeLabels[e.offer.type] }}</span><span class="who">{{ names(e) }}</span></span>
            <span class="title">{{ e.title }}</span>
          </span>
          <i class="perf" aria-hidden="true"></i>
          <span class="stub">
            <b class="day">{{ day(e.date) }}</b>
            <span class="make">补票<small><Icon name="shard" :size="10" />{{ e.offer.price }}</small></span>
          </span>
        </button>
        <div v-else class="stub-card empty" :class="e.place">
          <span class="face">
            <span class="meta"><span v-if="e.kind" class="kind">{{ e.kind }}</span><span class="who">{{ names(e) }}</span></span>
            <span class="title">{{ e.title }}</span>
          </span>
          <i class="perf" aria-hidden="true"></i>
          <span class="stub">
            <b class="day">{{ day(e.date) }}</b>
            <span class="gone">{{ e.place === "live" ? "直播中" : "错过" }}</span>
          </span>
        </div>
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
/* ---- The month as a record: grooves for its broadcasts round a label with the month on it, what it has beside. */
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
.groove.got {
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
.groove.live {
  opacity: 0.6;
  animation: owed 1.4s var(--ease-in-out) infinite;
}
.groove.later {
  stroke: rgb(255 255 255 / 0.07);
  stroke-width: 6;
}
.groove.lit {
  stroke-width: 14;
}
@keyframes owed {
  50% { opacity: 0.45; }
}
.label {
  fill: var(--c-500);
}
.full .label {
  fill: #e9b44c;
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
/* Every broadcast of the month that is over has its ticket: a gold stamp on the record's corner. */
.all-in {
  position: absolute;
  top: 10px;
  right: 12px;
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  border: 2px solid #e2a93a;
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--surface), inset 0 0 0 3.5px #e2a93a;
  color: #c98a1c;
  font: 900 15px/1 var(--font);
  letter-spacing: 0.08em;
  rotate: -12deg;
  animation: stamp-in 520ms var(--ease-out) both;
}
@keyframes stamp-in {
  from { opacity: 0; scale: 1.8; rotate: -26deg; }
}
.calm .groove,
.calm .all-in {
  animation: none;
}
.stubs > li {
  border-radius: var(--radius-l);
  transition: transform var(--dur-fast) var(--ease-out);
}
.stubs > li.lit {
  transform: translateX(-3px);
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
.stubs {
  display: grid;
  gap: 10px;
}

/* A concert ticket's stub: the members' colours down its left edge, its face, a row of holes, and the date on the part
 * that was kept. */
.stub-card {
  --x: 88px;
  --bite: 6px;
  position: relative;
  display: flex;
  align-items: stretch;
  width: 100%;
  min-height: 70px;
  box-sizing: border-box;
  padding: 0;
  border: 0;
  border-radius: var(--radius-l);
  background:
    radial-gradient(120% 140% at 100% 0, color-mix(in srgb, var(--c-100) 70%, transparent), transparent 60%),
    var(--surface);
  --paper: 1;
  color: var(--ink);
  font: inherit;
  text-align: left;
  filter: drop-shadow(0 1px 2px rgba(var(--shadow-rgb), 0.06)) drop-shadow(0 6px 12px rgba(var(--shadow-rgb), 0.1));
  -webkit-mask:
    radial-gradient(circle at calc(100% - var(--x)) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at calc(100% - var(--x)) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at calc(100% - var(--x)) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at calc(100% - var(--x)) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
}
.band {
  flex: none;
  width: 7px;
  margin: 9px 0 9px 8px;
  border-radius: 4px;
  background: var(--band);
}
.face {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  padding: 10px 14px 12px 11px;
}
.meta {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  min-width: 0;
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-2);
}
.kind {
  flex: none;
  padding: 3px 6px;
  border-radius: 4px;
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
  font-weight: 800;
}
.who {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.title {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 var(--fs-strong)/1.25 var(--font);
}
.perf {
  position: absolute;
  top: 9px;
  bottom: 9px;
  right: var(--x);
  width: 3px;
  margin-right: -1.5px;
  background: radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
  --paper: 1;
}
.stub {
  flex: none;
  width: var(--x);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 3px;
  padding: 8px 6px 16px;
}
.day {
  font: 800 24px/1 var(--font-latin);
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
}
.weekday {
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-3);
}
.stay {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--coral-ink);
  font-variant-numeric: tabular-nums;
}
.no {
  position: absolute;
  right: 0;
  bottom: 5px;
  width: var(--x);
  text-align: center;
  font: 800 9px/1 var(--font-latin);
  letter-spacing: 0.16em;
  color: var(--ink-3);
  opacity: 0.8;
}
/* Made up for with shards: a round red stamp pressed on the perforation, clear of the date. */
.stamp {
  position: absolute;
  right: calc(var(--x) - 9px);
  top: 50%;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 2px solid currentColor;
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--surface), inset 0 0 0 3px currentColor;
  color: color-mix(in srgb, var(--c-700) 80%, transparent);
  font: 800 12px/1 var(--font);
  letter-spacing: 0.08em;
  transform: translateY(-50%) rotate(-14deg);
  mix-blend-mode: multiply;
  pointer-events: none;
}
/* Multiply vanishes on the night paper: the ink is lit instead. */
:root[data-theme="aulos"] .stamp {
  color: color-mix(in srgb, var(--c-400) 85%, transparent);
  mix-blend-mode: normal;
}
.landing .stamp {
  animation: stamp-down 420ms var(--ease-out) both;
}
@keyframes stamp-down {
  from {
    opacity: 0;
    transform: translateY(-50%) rotate(-24deg) scale(1.8);
  }
  60% {
    opacity: 1;
  }
}
.calm .landing .stamp {
  animation: none;
}

/* A broadcast without its ticket: the empty place of it, dashed. One missed of late is to make up for: the place is a
 * key, its stub the coral 补票. One missed for good is faint, and one going on now waits for its ticket. */
.stub-card.empty {
  background: transparent;
  filter: none;
  outline: 1.5px dashed var(--c-300);
  outline-offset: -1.5px;
  color: var(--ink-3);
}
.empty .face {
  padding-left: 26px;
}
.empty .kind {
  background: none;
  padding: 0;
  color: inherit;
}
.empty .day {
  color: var(--ink-3);
}
.stub-card.missed {
  opacity: 0.6;
}
.stub-card.live {
  outline-color: var(--c-500);
  animation: owed 1.6s var(--ease-in-out) infinite;
}
.gone {
  font: 800 var(--fs-label)/1 var(--font);
  color: var(--ink-3);
}
.live .gone {
  color: var(--coral-ink);
}
.owed {
  cursor: pointer;
  outline-color: var(--c-400);
  color: var(--ink-2);
  transition: background var(--dur-fast), color var(--dur-fast);
}
.owed:hover:not(:disabled),
.owed:focus-visible {
  background: var(--c-50);
  --paper: 1;
  color: var(--ink);
}
.owed:disabled {
  cursor: wait;
}
.make {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
  padding: 5px 8px;
  border-radius: var(--radius-key-s);
  background: linear-gradient(180deg, var(--c-400), var(--c-500));
  --paper: 0;
  color: #fff;
  font: 800 var(--fs-label)/1 var(--font);
  box-shadow: 0 2px 0 var(--c-600);
}
.make small {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  margin-left: 2px;
  font: 800 var(--fs-caption)/1 var(--font-latin);
}
.calm .stub-card.live {
  animation: none;
}
</style>
