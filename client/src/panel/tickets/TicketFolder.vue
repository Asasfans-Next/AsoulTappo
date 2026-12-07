<script setup lang="ts">
// The save's live tickets (票夹), in the schedule page: one a broadcast it stayed with, kept by month with the newest
// first, as the stub of a concert ticket in the colours of its members, its number counting from the first. The
// broadcasts it missed of late lie among them as empty places, to make up for with shards (补票). At the top, how many of
// each member's broadcasts it stayed with this year. Nobody else sees any of it.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { LiveTicket, TicketMakeupOffer } from "../../net/api";
import { liveCalendar } from "../../stores/liveCalendar";
import { liveServerNowMs } from "../../stores/liveCalendarClock";
import { status } from "../../stores/player";
import {
  buyTicketMakeup, loadTicketFolder, ticketBuyError, ticketBuying, ticketDate, ticketFolder, ticketMemberColor, ticketMemberName, ticketMembers, ticketSave,
  ticketsEnabled, ticketsError, ticketsLoading, ticketTypeLabels,
} from "../../stores/tickets";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import Modal from "../../ui/Modal.vue";
import { resolveMemberStripe, WEEKDAY_NAMES, weekdayOfDateKey } from "../schedule/scheduleView";

type Entry = LiveTicket | TicketMakeupOffer;
const missed = (t: Entry): t is TicketMakeupOffer => "price" in t;

/** Each earned ticket's number: the first one the save got is 1. */
const numbers = computed(() => {
  const earned = [...(ticketFolder.value?.tickets ?? [])].sort((a, b) => ticketDate(a).localeCompare(ticketDate(b)) || a.earnedAt - b.earnedAt);
  return new Map(earned.map((t, i) => [t.eventId, i + 1]));
});
const months = computed(() => {
  const folder = ticketFolder.value;
  const entries: Entry[] = [...(folder?.tickets ?? []), ...(folder?.makeupOffers ?? [])];
  const groups = new Map<string, Entry[]>();
  for (const t of entries.sort((a, b) => ticketDate(b).localeCompare(ticketDate(a)))) {
    const month = ticketDate(t).slice(0, 7);
    groups.set(month, [...(groups.get(month) ?? []), t]);
  }
  return groups;
});
const year = computed(() => ticketMembers.map((id) => ({
  id, name: ticketMemberName(id), color: ticketMemberColor(id), n: ticketFolder.value?.yearCounts[id] ?? 0,
})));

const day = (date: string) => date.slice(5).replace("-", ".");
const weekday = (date: string) => WEEKDAY_NAMES[weekdayOfDateKey(date)];
const names = (t: Entry) => t.memberIds.map(ticketMemberName).join(" · ");
/** How long it stayed, as the stub has it: 1:05 for an hour and five minutes, 42' under an hour. */
function stay(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")}` : `${m}'`;
}

const selected = ref<TicketMakeupOffer | null>(null);
function confirmMakeup() {
  const offer = selected.value;
  selected.value = null;
  if (offer) void buyTicketMakeup(offer);
}
/** The ticket just made up for: it is stamped as it comes in. */
const stamped = ref("");
watch(() => ticketFolder.value?.tickets, (now, before) => {
  const was = new Set((before ?? []).map((t) => t.eventId));
  const fresh = (now ?? []).find((t) => t.makeup && !was.has(t.eventId));
  stamped.value = before && fresh ? fresh.eventId : "";
});

watch([ticketSave, ticketsEnabled], () => { selected.value = null; });
watch([ticketSave, ticketsEnabled, () => status.value?.ticketNew?.map((t) => t.eventId).join(",")], () => {
  void loadTicketFolder();
}, { immediate: true });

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
    <ul v-if="ticketFolder" class="year" aria-label="今年陪看">
      <li v-for="m in year" :key="m.id" :class="{ none: !m.n }" :style="{ '--member': m.color }">
        <i aria-hidden="true"></i>{{ m.name }}<b>{{ m.n }}</b>
      </li>
    </ul>

    <p v-if="ticketsError" class="state" role="status">
      {{ ticketsError }}
      <button type="button" class="ui-btn small" @click="loadTicketFolder">重试</button>
    </p>
    <p v-else-if="!ticketFolder && ticketsLoading" class="ui-empty">加载中…</p>
    <p v-else-if="ticketFolder && !months.size" class="state empty">
      <Icon name="tv" :size="16" />直播时开着桌宠，就能拿到票根
    </p>
    <p v-if="ticketBuyError" class="ui-error" role="alert">{{ ticketBuyError }}</p>

    <section v-for="[month, list] in months" :key="month" class="month">
      <h4 class="month-name">{{ month.replace("-", ".") }}</h4>
      <ul class="stubs">
        <li v-for="t in list" :key="t.eventId">
          <button
            v-if="missed(t)" type="button" class="stub-card missed" :disabled="ticketBuying || ticketsLoading"
            :aria-label="`补票：${t.title}`" @click="selected = t"
          >
            <span class="face">
              <span class="meta"><span class="kind">{{ ticketTypeLabels[t.type] }}</span><span class="who">{{ names(t) }}</span></span>
              <span class="title">{{ t.title }}</span>
            </span>
            <i class="perf" aria-hidden="true"></i>
            <span class="stub">
              <b class="day">{{ day(ticketDate(t)) }}</b>
              <span class="make"><Icon name="shard" :size="11" />{{ t.price }}</span>
            </span>
          </button>
          <article
            v-else class="stub-card" :class="{ makeup: t.makeup, landing: stamped === t.eventId }"
            :style="{ '--band': resolveMemberStripe(t.memberIds, false) }"
          >
            <i class="band" aria-hidden="true"></i>
            <div class="face">
              <p class="meta"><span class="kind">{{ ticketTypeLabels[t.type] }}</span><span class="who">{{ names(t) }}</span></p>
              <h5 class="title" :title="t.title">{{ t.title }}</h5>
            </div>
            <i class="perf" aria-hidden="true"></i>
            <div class="stub">
              <b class="day">{{ day(ticketDate(t)) }}</b>
              <span class="weekday">{{ weekday(ticketDate(t)) }}</span>
              <span class="stay" :title="`陪看 ${stay(t.watchedSeconds)}`"><Icon name="clock" :size="10" />{{ stay(t.watchedSeconds) }}</span>
            </div>
            <span class="no">NO.{{ String(numbers.get(t.eventId) ?? 0).padStart(3, "0") }}</span>
            <span v-if="t.makeup" class="stamp" aria-label="补票">补票</span>
          </article>
        </li>
      </ul>
    </section>

    <Modal v-if="selected" title="补票" heading @close="selected = null">
      <div class="confirm">
        <p class="what"><b>{{ day(ticketDate(selected)) }}</b>{{ selected.title }}</p>
        <div class="actions">
          <button type="button" class="ui-btn" @click="selected = null">取消</button>
          <button type="button" class="ui-btn primary" :disabled="ticketBuying || ticketsLoading" @click="confirmMakeup">
            补票<small><Icon name="shard" :size="11" />{{ selected.price }}</small>
          </button>
        </div>
      </div>
    </Modal>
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
/* This year's count of each member's broadcasts, a pill each. */
.year {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.year li {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px 0 8px;
  border-radius: 13px;
  background: var(--surface);
  --paper: 1;
  box-shadow: var(--shadow-key);
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
}
.year i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--member);
}
.year b {
  margin-left: 2px;
  font: 800 var(--fs-number)/1 var(--font-latin);
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.year li.none {
  opacity: 0.6;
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
.month-name {
  margin: 0 0 8px 2px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  letter-spacing: 0.16em;
  color: var(--ink-3);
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

/* A broadcast missed of late: an empty place for its ticket, to make up for. */
.stub-card.missed {
  background: transparent;
  filter: none;
  cursor: pointer;
  outline: 1.5px dashed var(--c-300);
  outline-offset: -1.5px;
  color: var(--ink-3);
  transition: background var(--dur-fast), color var(--dur-fast);
}
.missed .face {
  padding-left: 26px;
}
.missed:hover:not(:disabled),
.missed:focus-visible {
  background: var(--c-50);
  --paper: 1;
  color: var(--ink-2);
}
.missed:disabled {
  cursor: wait;
}
.missed .kind {
  background: none;
  padding: 0;
  color: inherit;
}
.missed .day {
  color: var(--ink-3);
}
.make {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px 8px;
  border-radius: var(--radius-key-s);
  background: linear-gradient(180deg, var(--c-400), var(--c-500));
  --paper: 0;
  color: #fff;
  font: 800 var(--fs-label)/1 var(--font-latin);
}
.make::before {
  content: "补票";
  margin-right: 4px;
  font-family: var(--font);
}

.confirm {
  display: grid;
  gap: 14px;
  min-width: 260px;
}
.what {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 0;
  font: 800 var(--fs-strong)/1.3 var(--font);
}
.what b {
  font: 800 20px/1 var(--font-latin);
  color: var(--coral-ink);
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.actions small {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: 6px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  opacity: 0.9;
}
</style>
