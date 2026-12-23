<script setup lang="ts">
// The calendar (日历): this month at the left, the day, the week or the save's live tickets at the right. The check-in
// is the calendar's too: while today's waits, each visit opens on it, the calendar card at full size over the page
// (schedule/CheckinStage.vue), and once today's card has turned the stage folds down into the small calendar. The small
// calendar carries one kind of mark at a time: a day's show or how many broadcasts are on, or the tickets held while the folder shows. What each
// day's check-in paid is on the check-in card alone; under the small calendar is only how many days were checked in.
import {
  computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch, type ComponentPublicInstance,
} from "vue";
import {
  DEFAULT_CALENDAR_MEMBERS,
  FOLLOWABLE_MEMBER_IDS,
  type CalendarEventItem,
  type CalendarResponse,
  type FollowableMemberId,
} from "../calendar/types";
import { copyText } from "../composables/tauri";
import { usePageActive } from "../composables/usePageActive";
import { isEventFollowed, liveCalendar, loadLiveCalendar } from "../stores/liveCalendar";
import { calendarReactions, reactionWeek, useCalendarReactions } from "../stores/calendarReactions";
import { checkins, loadCheckinMonth, loadCheckins, online, status } from "../stores/player";
import type { CheckinMonth } from "../net/api";
import { liveTitle } from "../calendar/title";
import { settings } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import Icon from "../ui/Icon.vue";
import { bump, squash } from "../ui/motion";
import SegTabs from "../ui/SegTabs.vue";
import CheckinStage from "./schedule/CheckinStage.vue";
import { CLEAR_AT, FOLD_MS, UNFOLD_MS, type FoldTarget } from "./schedule/checkinFold";
import LiveTicketCard from "./schedule/LiveTicketCard.vue";
import { faceIds } from "./schedule/memberLook";
import NextUp from "./schedule/NextUp.vue";
import WeekAgenda from "./schedule/WeekAgenda.vue";
import TicketFolder from "./tickets/TicketFolder.vue";
import { folderEntries, folderSummary, MAKEUP_OPENS_SEC } from "./tickets/folder";
import {
  buyTicketMakeup, loadTicketFolder, markTicketsSeen, refreshTicketFolder, ticketBuying, ticketDate, ticketFolder,
  ticketProgress, ticketSave, ticketsEnabled, ticketsLoading, ticketsReadAt, unseenTicketCount,
} from "../stores/tickets";
import { liveServerNowMs } from "../stores/liveCalendarClock";
import type { TicketMakeupOffer } from "../net/api";
import Modal from "../ui/Modal.vue";
import { ui } from "../stores/ui";
import ScheduleDetailModal from "./schedule/ScheduleDetailModal.vue";
import ScheduleReminderDialog from "./schedule/ScheduleReminderDialog.vue";
import {
  GROUP_DOT_BG,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT,
  buildDayAgenda,
  buildMonthGrid,
  buildWeekAgenda,
  buildWeekStrip,
  calendarRequestWindow,
  dayRows,
  filterScheduleEvents,
  formatShortDate,
  getTicketState,
  isPreLive,
  memberColorForId,
  memberNameForId,
  parseDateKey,
  shiftDateKey,
  shiftMonth,
  toScheduleDateKey,
  weekdayOfDateKey,
  type CalendarDayCell,
  type ScheduleCategoryFilter,
} from "./schedule/scheduleView";

const CLOCK_TICK_MS = 30_000;
const pageActive = usePageActive();
const nowSec = ref(Math.floor(Date.now() / 1000));
let clockTimer: ReturnType<typeof setInterval> | undefined;

function startClock() {
  nowSec.value = Math.floor(Date.now() / 1000);
  if (clockTimer !== undefined) return;
  clockTimer = setInterval(() => {
    nowSec.value = Math.floor(Date.now() / 1000);
  }, CLOCK_TICK_MS);
}
function stopClock() {
  if (clockTimer !== undefined) {
    clearInterval(clockTimer);
    clockTimer = undefined;
  }
}

const todayKey = computed(() => toScheduleDateKey(nowSec.value, settings.scheduleZone));
const selectedDate = ref(todayKey.value);
const initialParsed = parseDateKey(selectedDate.value)!;
const viewYear = ref(initialParsed.year);
const viewMonth = ref(initialParsed.month);

type AgendaMode = "day" | "week" | "tickets";
const agendaMode = ref<AgendaMode>("day");
/** Stubs torn off a card and still on their way to the 票夹 key: the key's count takes them in as they land. */
const stubsInFlight = ref(new Set<string>());
const ticketBadge = computed(() => Math.max(0, unseenTicketCount.value - stubsInFlight.value.size));
/** The day, the week, and the save's live tickets where the server gives them (panel/tickets/TicketFolder.vue). */
const MODE_TABS = computed<{ id: AgendaMode; label: string }[]>(() => [
  { id: "day", label: "当天" },
  { id: "week", label: "周议程" },
  ...(ticketsEnabled.value ? [{ id: "tickets" as const, label: "票夹", count: ticketBadge.value || undefined }] : []),
]);
// The desk's ticket bubble opens the page on the tickets (below, with the check-in).
watch(ticketsEnabled, (on) => { if (!on && agendaMode.value === "tickets") agendaMode.value = "day"; });

const category = ref<ScheduleCategoryFilter>("all");
const CATEGORY_TABS: { id: ScheduleCategoryFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "live", label: "直播" },
  { id: "other", label: "其他" },
];

const selectedMembers = ref<string[]>([]);
const onlyFollowed = ref(false);

const MEMBER_CHIPS: { id: FollowableMemberId; label: string; color: string }[] = FOLLOWABLE_MEMBER_IDS.map((id) => ({
  id,
  label: id === "asoul" ? "团播" : DEFAULT_CALENDAR_MEMBERS[id]!.name,
  color: id === "asoul" ? GROUP_DOT_BG : memberColorForId(id) ?? "var(--c-400)",
}));

function toggleMemberChip(id: string) {
  if (selectedMembers.value.includes(id)) {
    selectedMembers.value = selectedMembers.value.filter((m) => m !== id);
  } else {
    selectedMembers.value = [...selectedMembers.value, id];
  }
}

const hasActiveFilter = computed(
  () => category.value !== "all" || selectedMembers.value.length > 0 || onlyFollowed.value,
);
function clearFilters() {
  category.value = "all";
  selectedMembers.value = [];
  onlyFollowed.value = false;
}

const extraSnapshot = ref<CalendarResponse | null>(null);
let windowReqSeq = 0;

const membersMap = computed(() => ({
  ...DEFAULT_CALENDAR_MEMBERS,
  ...(extraSnapshot.value?.members ?? {}),
  ...(liveCalendar.value.snapshot?.members ?? {}),
}));
const allEvents = computed(() => {
  const base = liveCalendar.value.snapshot?.events ?? [];
  const extra = extraSnapshot.value?.events ?? [];
  if (!extra.length) return base;
  const byId = new Map<string, CalendarEventItem>();
  for (const ev of extra) byId.set(ev.id, ev);
  for (const ev of base) {
    const prev = byId.get(ev.id);
    if (!prev || ev.revision >= prev.revision) byId.set(ev.id, ev);
  }
  return [...byId.values()];
});

const filteredEvents = computed(() =>
  filterScheduleEvents(
    allEvents.value,
    {
      category: category.value,
      memberIds: selectedMembers.value,
      onlyFollowed: onlyFollowed.value,
    },
    (ev) => isEventFollowed(ev),
  ),
);

/** With nothing followed or starred, every broadcast is one to look forward to. */
const followsAny = computed(() => settings.liveFollowMembers.length + settings.liveStarred.length > 0);
const isLit = (ev: CalendarEventItem) => !followsAny.value || isEventFollowed(ev);

const monthCells = computed(() =>
  buildMonthGrid(viewYear.value, viewMonth.value, filteredEvents.value, {
    zone: settings.scheduleZone,
    todayKey: todayKey.value,
    selectedDate: selectedDate.value,
    nowSec: nowSec.value,
    isLit,
  }),
);

/** Without the last row when the month does not reach it: the days of other months only keep their places. */
const monthWeeks = computed(() => monthCells.value.slice(0, monthCells.value[35]!.inMonth ? 42 : monthCells.value[28]!.inMonth ? 35 : 28));
/** The broadcast to look forward to first, or the one on now, and which of its members to show: one of those looked for. */
const nextUp = computed(() => {
  const [event] = filteredEvents.value
    .filter((ev): ev is CalendarEventItem & { startAt: number } => ev.startAt != null && ev.status !== "cancelled" && isLit(ev))
    .filter((ev) => faceIds(ev.memberIds).length && getTicketState(ev, nowSec.value, settings.scheduleZone) !== "ended")
    .sort((a, b) => a.startAt - b.startAt);
  if (!event) return null;
  const ids = faceIds(event.memberIds);
  const wanted: readonly string[] = selectedMembers.value.length ? selectedMembers.value : settings.liveFollowMembers;
  return { event, face: ids.find((id) => wanted.includes(id)) ?? ids[0]! };
});
const whoNames = (cell: CalendarDayCell) => cell.who.map((id) => (id === "asoul" ? "团播" : memberNameForId(id, membersMap.value))).join("、");
const dotOf = (id: string) => (id === "asoul" ? GROUP_DOT_BG : memberColorForId(id, membersMap.value) ?? "var(--c-400)");
const weekCells = computed(() =>
  buildWeekStrip(selectedDate.value, filteredEvents.value, {
    zone: settings.scheduleZone,
    todayKey: todayKey.value,
    selectedDate: selectedDate.value,
    nowSec: nowSec.value,
    isLit,
  }),
);

const dayAgenda = computed(() => buildDayAgenda(filteredEvents.value, selectedDate.value, nowSec.value, settings.scheduleZone));
const dayList = computed(() => dayRows(dayAgenda.value, nowSec.value, settings.scheduleZone));
const weekAgenda = computed(() => buildWeekAgenda(filteredEvents.value, selectedDate.value, todayKey.value, settings.scheduleZone));
const weekEventTotal = computed(() => weekAgenda.value.reduce((sum, d) => sum + d.events.length, 0));
const upcomingAfterWeek = computed(() => {
  const sunday = weekAgenda.value[6]?.date ?? selectedDate.value;
  return buildDayAgenda(filteredEvents.value, sunday, nowSec.value, settings.scheduleZone).upcomingAfter;
});

/** The broadcasts the agenda shows, for asoul.love's reactions to them: the weeks they start in are kept fresh. */
const shownEvents = computed(() => {
  if (agendaMode.value === "tickets") return [];
  if (agendaMode.value === "day") return [...dayAgenda.value.dayEvents, ...dayAgenda.value.upcomingAfter.map((i) => i.event)];
  return upcomingAfterWeek.value.map((i) => i.event);
});
const reactionWeeks = computed(() => [...new Set(shownEvents.value.map(reactionWeek).filter((w): w is string => !!w))].sort());
useCalendarReactions(() => reactionWeeks.value, () => pageActive.value);

/** The month's tickets for the folder (panel/tickets/folder.ts): the heading counts those held, and says 全勤 once
 *  every member broadcast of the month that is over is held. */
const folderList = computed(() => folderEntries({
  events: allEvents.value, tickets: ticketFolder.value?.tickets ?? [], offers: ticketFolder.value?.makeupOffers ?? [],
  monthKey: `${viewYear.value}-${String(viewMonth.value).padStart(2, "0")}`, nowSec: nowSec.value,
  zone: settings.scheduleZone,
}));
const folderSum = computed(() => folderSummary(folderList.value));
const folderHeld = computed(() => folderSum.value.held);
const folderFull = computed(() => folderSum.value.full);

const agendaTitle = computed(() => {
  if (agendaMode.value === "tickets") return `${viewMonth.value}月票夹`;
  if (agendaMode.value === "day") {
    return `${formatShortDate(selectedDate.value)} ${WEEKDAY_NAMES[weekdayOfDateKey(selectedDate.value)]}`;
  }
  const first = weekAgenda.value[0]?.date;
  const last = weekAgenda.value[6]?.date;
  return first && last ? `${formatShortDate(first)} – ${formatShortDate(last)}` : "";
});
const agendaCount = computed(() =>
  agendaMode.value === "tickets" ? folderHeld.value
    : agendaMode.value === "day" ? dayAgenda.value.dayEvents.length : weekEventTotal.value,
);

const reminderCount = computed(() =>
  settings.liveRemind ? settings.liveFollowMembers.length + settings.liveStarred.length : 0,
);

const requestWindow = computed(() =>
  calendarRequestWindow(monthCells.value[0]!.date, monthCells.value[41]!.date, settings.scheduleZone),
);

async function maybeLoadWindow(from: string, until: string, force = false) {
  const seq = ++windowReqSeq;
  const win = liveCalendar.value.snapshot?.window;
  if (!force && win && from >= win.from && until <= win.until) {
    extraSnapshot.value = null;
    return;
  }
  if (!force && extraSnapshot.value && from >= extraSnapshot.value.window.from && until <= extraSnapshot.value.window.until) {
    return;
  }
  const res = await loadLiveCalendar({ force, from, until });
  if (seq === windowReqSeq && res) extraSnapshot.value = res;
}

/** A date of the week pressed: that day's tickets. */
function openDay(date: string) {
  selectDay(date);
  agendaMode.value = "day";
}
function selectDay(date: string) {
  selectedDate.value = date;
  if (agendaMode.value === "tickets") agendaMode.value = "day";
  const p = parseDateKey(date);
  if (p) {
    viewYear.value = p.year;
    viewMonth.value = p.month;
  }
}

function stepMonth(delta: number) {
  const next = shiftMonth(viewYear.value, viewMonth.value, delta);
  viewYear.value = next.year;
  viewMonth.value = next.month;
}

function stepWeek(delta: number) {
  selectDay(shiftDateKey(selectedDate.value, delta * 7));
}

function jumpToday() {
  selectDay(todayKey.value);
}

watch(() => settings.scheduleZone, (_, previousZone) => {
  if (selectedDate.value !== toScheduleDateKey(nowSec.value, previousZone)) return;
  const previous = parseDateKey(selectedDate.value)!;
  if (viewYear.value === previous.year && viewMonth.value === previous.month) jumpToday();
  else selectedDate.value = todayKey.value;
});

watch(
  [
    () => requestWindow.value.from,
    () => requestWindow.value.until,
    () => liveCalendar.value.snapshot?.window.from,
    () => liveCalendar.value.snapshot?.window.until,
  ],
  ([from, until, baseFrom, baseUntil]) => {
    if (baseFrom && baseUntil) void maybeLoadWindow(from, until);
  },
  { immediate: true },
);

const detailEventId = ref<string | null>(null);
const detailFallback = ref<CalendarEventItem | null>(null);
const detailEvent = computed(() => {
  if (!detailEventId.value) return null;
  return allEvents.value.find((e) => e.id === detailEventId.value) ?? detailFallback.value;
});
function openDetail(ev: CalendarEventItem) {
  detailEventId.value = ev.id;
  detailFallback.value = ev;
}
function closeDetail() {
  detailEventId.value = null;
  detailFallback.value = null;
}

const reminderOpen = ref(false);
function openReminderFromDetail() {
  closeDetail();
  reminderOpen.value = true;
}

const linkErrorUrl = ref("");
const linkCopied = ref(false);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

function onLinkError(url: string) {
  linkErrorUrl.value = url;
  linkCopied.value = false;
}
async function copyFailedLink() {
  if (!linkErrorUrl.value) return;
  try {
    await copyText(linkErrorUrl.value);
    linkCopied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      linkCopied.value = false;
    }, 1300);
  } catch {
    /* clipboard failure already logged in tauri.ts */
  }
}

function refresh() {
  linkErrorUrl.value = "";
  void loadLiveCalendar({ force: true });
  const { from, until } = requestWindow.value;
  const win = liveCalendar.value.snapshot?.window;
  if (win && (from < win.from || until > win.until)) {
    void maybeLoadWindow(from, until, true);
  }
}

// ---------------------------------------------------------------- the check-in, the calendar's first view of the day
// The stage covers the page while the page stays laid out under it, unseen, for the stage to fold into.
const calHeadEl = ref<HTMLElement>();
const calSheetEl = ref<HTMLElement>();
const stage = ref<InstanceType<typeof CheckinStage>>();
const checkinWaits = computed(() => online.value && !!(status.value?.checkin?.available ?? checkins.value?.available));
/** The day whose check-in waits (the server's today in the calendar's time zone), its square in the small calendar a
 *  sealed card. */
const dueDate = computed(() => (checkinWaits.value ? checkins.value?.today ?? todayKey.value : ""));
/** The check-in stage is over the page. */
const staged = ref(false);
/** The stage opens out of the small calendar (today's square pressed) rather than arriving with the page. */
const unfoldFrom = ref<FoldTarget | null>(null);
/** The page comes back as the stage folds: the small calendar as the stage clears off it, the rest after it. */
const landing = ref(false);
/** The page shows through the stage fading off: today's card was not turned here (offline, or done elsewhere). */
const surfacing = ref(false);
/** Today's card is pressed or turning, or the stage is folding: the check-in going done meanwhile is the stage's own. */
let stageBusy = false;
let folding = false;
let foldTimer: ReturnType<typeof setTimeout> | undefined;
let landTimer: ReturnType<typeof setTimeout> | undefined;
let unfoldTimer: ReturnType<typeof setTimeout> | undefined;
function onStageBusy(on: boolean): void {
  stageBusy = on;
  // Today's card refused (checked in on another device meanwhile, or offline): the check-in that went done while it was
  // pressed takes the stage off now, as it would have then (watch(checkinWaits) below).
  if (!on && staged.value && !checkinWaits.value && !folding) {
    if (pageActive.value) void closeStage("fade");
    else staged.value = false;
  }
}

/** The small calendar to fold into; none in a narrow panel, which hides it. */
function foldTarget(): FoldTarget | null {
  const head = calHeadEl.value, sheet = calSheetEl.value;
  if (!head || !sheet || !head.getClientRects().length) return null;
  const cells = new Map<string, Element>();
  for (const cell of sheet.querySelectorAll<HTMLElement>(".day-cell[data-date]")) cells.set(cell.dataset.date!, cell);
  return { head, sheet, cells };
}
/** Puts the stage over the page: dealt in with the page on arrival, or opening out of the small calendar `from`. */
function openStage(from: FoldTarget | null): void {
  if (staged.value) return;
  unfoldFrom.value = reducedMotion.value ? null : from;
  staged.value = true;
  clearTimeout(unfoldTimer);
  if (unfoldFrom.value) unfoldTimer = setTimeout(() => (unfoldFrom.value = null), UNFOLD_MS);
  else void nextTick(() => stage.value?.deal());
}
/** A day of the small calendar pressed: the one whose check-in waits opens the stage; with the folder showing, a day
 *  with tickets in it has its first one brought into view; any other shows its day. */
async function pressDay(date: string): Promise<void> {
  if (date !== dueDate.value || staged.value) {
    if (agendaMode.value === "tickets" && seekFolderDay(date)) {
      selectedDate.value = date;
      return;
    }
    return selectDay(date);
  }
  // The month may never have come (the page opened offline): the stage needs it for the day and the week.
  if (!checkins.value) await loadCheckins();
  if (checkinWaits.value && pageActive.value) openStage(foldTarget());
}
/** Today's card has turned: a moment to see what it paid, then the stage folds into the small calendar. */
const LINGER_MS = 700;
/** Long enough for the last of the page to come back after the fold. */
const LAND_MS = 760;
function onSigned(): void {
  clearTimeout(foldTimer);
  foldTimer = setTimeout(() => void closeStage(), reducedMotion.value || !pageActive.value ? 0 : LINGER_MS);
}
/** Takes the stage off: folded into the small calendar once today's card has turned here, else faded off where it is. */
async function closeStage(how: "fold" | "fade" = "fold"): Promise<void> {
  if (!staged.value || folding) return;
  folding = true;
  const at = stage.value;
  if (at && pageActive.value && !reducedMotion.value && how === "fade") {
    surfacing.value = true;
    await at.fade();
  } else if (at && pageActive.value && !reducedMotion.value) {
    // The day just checked in has to be in the small calendar to land in; a month looked back over is already there.
    const day = checkins.value?.today ?? todayKey.value;
    const p = parseDateKey(day);
    if (p && !reviewing.value && (p.year !== viewYear.value || p.month !== viewMonth.value)) {
      viewYear.value = p.year;
      viewMonth.value = p.month;
      await nextTick();
    }
    const to = foldTarget();
    landing.value = true;
    if (to) {
      const square = reviewing.value ? undefined : to.cells.get(day);
      if (square) setTimeout(() => squash(square), FOLD_MS - 40);
      await at.fold(to);
    } else {
      await at.fade();
    }
  }
  at?.finish();
  staged.value = false;
  surfacing.value = false;
  unfoldFrom.value = null;
  stageBusy = false;
  folding = false;
  clearTimeout(landTimer);
  landTimer = setTimeout(() => (landing.value = false), LAND_MS);
}
// The desk's ticket bubble opens the page on the tickets, over the check-in.
/** The page was opened for the tickets (the desk's bubble): the check-in waits for another visit. */
let cameForTickets = false;
watch(() => ui.scheduleView, (view) => {
  if (view !== "tickets") return;
  ui.scheduleView = "";
  if (!ticketsEnabled.value) return;
  agendaMode.value = "tickets";
  cameForTickets = true;
  if (!staged.value || stageBusy || folding) return;
  if (pageActive.value) void closeStage("fade");
  else staged.value = false;
}, { immediate: true });
/** Each visit while today's check-in waits opens on it. */
let arrivedAt = 0;
function arrive(): void {
  arrivedAt = Date.now();
  void loadCheckins();
  if (checkinWaits.value && !cameForTickets) {
    if (staged.value) void nextTick(() => stage.value?.deal());
    else openStage(null);
  } else if (staged.value && !stageBusy && !folding) {
    staged.value = false;
  }
  cameForTickets = false;
}
/** A check-in found to wait this soon after arriving (the save came in late) opens out of the small calendar; later
 *  (midnight while the page is read) today's square waits as a sealed card. */
const LATE_ARRIVAL_MS = 3000;
watch(checkinWaits, (waits, was) => {
  if (waits && was === false && pageActive.value && Date.now() - arrivedAt < LATE_ARRIVAL_MS) openStage(foldTarget());
  // Offline, or checked in on another device: the stage has nothing to wait for, and the calendar shows through it.
  else if (!waits && staged.value && !stageBusy && !folding) {
    if (pageActive.value) void closeStage("fade");
    else staged.value = false;
  }
});
// A new day (midnight, or a check-in on another device), another save, or the connection back with no month yet: the
// month is fetched again.
watch(() => [status.value?.player, status.value?.checkin?.available, online.value] as const, ([player, open, on], [was, wasOpen]) => {
  if (!pageActive.value || !player || !on) return;
  if (player !== was || (open && wasOpen === false) || !checkins.value) void loadCheckins();
});
// The check-in counts days in the calendar's time zone: in another zone today may be another date. Away from the page,
// the next visit fetches the month anyway (arrive).
watch(() => settings.scheduleZone, () => {
  if (pageActive.value) void loadCheckins();
});
// ---------------------------------------------------------------- earlier months, and looking back over one
/** The month of today's check-in ("YYYY-MM"). */
const checkinMonth = computed(() => checkins.value?.today.slice(0, 7) ?? "");
const viewKey = computed(() => `${viewYear.value}-${String(viewMonth.value).padStart(2, "0")}`);
/** Earlier months' check-ins as read while the small calendar turned to them, by month. */
const pastMonths = shallowRef(new Map<string, CheckinMonth>());
/** The record of `month`: this month's, an earlier one once read, or none. */
function recordOf(month: string): CheckinMonth | null {
  return month === checkinMonth.value ? checkins.value : pastMonths.value.get(month) ?? null;
}
const reading = new Set<string>();
async function readMonth(month: string): Promise<void> {
  if (!month || !checkinMonth.value || month >= checkinMonth.value || pastMonths.value.has(month) || reading.has(month)) return;
  reading.add(month);
  try {
    const record = await loadCheckinMonth(month);
    if (record) pastMonths.value = new Map(pastMonths.value).set(month, record);
  } finally {
    reading.delete(month);
  }
}
watch([viewKey, checkinMonth], ([month]) => void readMonth(month), { immediate: true });
// Another save, or another day's numbering (the check-in's time zone), reads the months again.
watch(() => status.value?.player, () => (pastMonths.value = new Map()));
/** Days checked in in the month shown; null while its record is not in, and for a month to come. */
const checkedDays = computed(() => recordOf(viewKey.value)?.days.length ?? null);
/** The month the check-in card looks back over while it does; none while it is today's check-in or put away. */
const reviewing = ref<string | null>(null);
/** The small calendar's month pressed: today's check-in while it waits, else the card opens to look back over the month
 *  shown. */
async function openCheckinCard(): Promise<void> {
  if (staged.value || !online.value) return;
  if (!checkins.value) await loadCheckins();
  if (!pageActive.value) return;
  if (checkinWaits.value) {
    reviewing.value = null;
    openStage(foldTarget());
    return;
  }
  const month = checkinMonth.value && viewKey.value > checkinMonth.value ? checkinMonth.value : viewKey.value;
  if (month !== viewKey.value) {
    const p = parseDateKey(`${month}-01`)!;
    viewYear.value = p.year;
    viewMonth.value = p.month;
    await nextTick();
  }
  reviewing.value = month;
  openStage(foldTarget());
}
/** The card turned to another month: the small calendar under it turns along, for the card to fold back into. */
function turnReview(month: string): void {
  if (!reviewing.value || !checkinMonth.value || month > checkinMonth.value) return;
  const p = parseDateKey(`${month}-01`);
  if (!p) return;
  reviewing.value = month;
  viewYear.value = p.year;
  viewMonth.value = p.month;
}
watch(staged, (on) => {
  if (!on) reviewing.value = null;
});

// ---------------------------------------------------------------- switching the view (当天 / 周议程 / 票夹)
// The view shown goes out away from the key pressed and the new one comes in from that key's side (`.view-*`). Vue's
// out-in mode renders only the latest view once the old one is out, so a key pressed mid-switch ends on its own view.
// Out of sight, under the check-in stage, or with reduced motion, the view changes at once.
const agendaScrollEl = ref<HTMLElement>();
const viewMotion = computed(() => !reducedMotion.value && pageActive.value && !staged.value && !landing.value && !surfacing.value);
/** The view on screen or coming in, which the next switch goes from; and the way the last one went out. */
let viewShown: AgendaMode = agendaMode.value;
let viewLeftDir = 1;
/** 1 when `to`'s key is right of the view on screen, -1 when left of it; back to the view going out, the way it went. */
function viewDirTo(to: AgendaMode): number {
  if (to === viewShown) return -viewLeftDir;
  const ids = MODE_TABS.value.map((t) => t.id);
  return ids.indexOf(to) < ids.indexOf(viewShown) ? -1 : 1;
}
function onViewBeforeLeave(el: Element): void {
  const view = el as HTMLElement;
  viewLeftDir = viewDirTo(agendaMode.value);
  view.style.setProperty("--dir", String(viewLeftDir));
  // Its keys stop taking presses on the way out.
  view.inert = true;
}
function onViewBeforeEnter(el: Element): void {
  (el as HTMLElement).style.setProperty("--dir", String(viewDirTo(agendaMode.value)));
  viewShown = agendaMode.value;
  // Each view starts at its top; the one before is already gone.
  if (agendaScrollEl.value) agendaScrollEl.value.scrollTop = 0;
}

// ---------------------------------------------------------------- the live tickets, on the days and on the broadcasts
const stubOf = computed(() => new Map((ticketFolder.value?.tickets ?? []).map((t) => [t.eventId, t])));
const offerOf = computed(() => new Map((ticketFolder.value?.makeupOffers ?? []).map((t) => [t.eventId, t])));
/** Each day's tickets: how many the save has (the small calendar marks a day with one), and the days with one to make
 *  up for (the folder can bring those into view). */
const dayStubs = computed(() => {
  const by = new Map<string, { got: number }>();
  for (const t of ticketFolder.value?.tickets ?? []) {
    const date = ticketDate(t);
    by.set(date, { got: (by.get(date)?.got ?? 0) + 1 });
  }
  for (const t of ticketFolder.value?.makeupOffers ?? []) {
    const date = ticketDate(t);
    if (!by.has(date)) by.set(date, { got: 0 });
  }
  return by;
});
/** A broadcast missed of late, picked to be made up for. */
const makeupFor = ref<TicketMakeupOffer | null>(null);
function confirmMakeup(): void {
  const offer = makeupFor.value;
  makeupFor.value = null;
  if (offer) void buyTicketMakeup(offer);
}
watch([ticketSave, ticketsEnabled, () => status.value?.ticketNew?.map((t) => t.eventId).join(",")], () => {
  makeupFor.value = null;
  void loadTicketFolder();
}, { immediate: true });

/** The folder, which a card's 可补票 tag and a day pressed in the small calendar bring a ticket of into view. */
const folderEl = ref<InstanceType<typeof TicketFolder>>();
const folderSeek = ref<{ id?: string; date?: string; n: number } | null>(null);
// A seek is for the folder on screen: one shown again later starts at its top.
watch(agendaMode, (mode) => {
  if (mode !== "tickets") folderSeek.value = null;
});
/** A day pressed on the small calendar with the folder showing: its first ticket, turning the folder to its month when
 *  the day is outside it. False when the folder has no ticket of that day. */
function seekFolderDay(date: string): boolean {
  if (folderEl.value?.seekDay(date)) return true;
  const p = parseDateKey(date);
  if (!p || !dayStubs.value.has(date) || (p.year === viewYear.value && p.month === viewMonth.value)) return false;
  viewYear.value = p.year;
  viewMonth.value = p.month;
  folderSeek.value = { date, n: (folderSeek.value?.n ?? 0) + 1 };
  return true;
}
/** A card's 可补票 tag: the folder on the month of that broadcast, its ticket brought into view there. */
function seekTicket(eventId: string): void {
  const offer = offerOf.value.get(eventId);
  const p = offer ? parseDateKey(ticketDate(offer)) : null;
  if (p) {
    viewYear.value = p.year;
    viewMonth.value = p.month;
  }
  agendaMode.value = "tickets";
  folderSeek.value = { id: eventId, n: (folderSeek.value?.n ?? 0) + 1 };
}
/** A broadcast is on now, past its lead-in. */
const liveNow = computed(() => allEvents.value.some((e) => e.kind === "live"
  && getTicketState(e, nowSec.value, settings.scheduleZone) === "live" && !isPreLive(e, nowSec.value, settings.scheduleZone)));
// While one is on and the page is in sight, the folder is read again now and then, so its progress keeps to the server's.
const PROGRESS_READ_MS = 60_000;
let progressTimer: ReturnType<typeof setInterval> | undefined;
watch(() => ticketsEnabled.value && online.value && pageActive.value && liveNow.value, (on) => {
  clearInterval(progressTimer);
  progressTimer = undefined;
  if (!on) return;
  void refreshTicketFolder();
  progressTimer = setInterval(() => void refreshTicketFolder(), PROGRESS_READ_MS);
}, { immediate: true });

/** A broadcast that ends becomes a missed one to make up for two minutes later (the server's MAKEUP_DELAY_SECONDS),
 *  with no ticket or save changing to reload the folder. While the page is in sight it is read again then, whichever
 *  view shows; coming back into sight, it is read at once when one opened meanwhile. */
const REREAD_AT_MOST_MS = 6 * 3600_000;
const makeupOpenings = computed(() => (liveCalendar.value.snapshot?.events ?? [])
  .filter((ev) => ev.kind === "live" && ev.status !== "cancelled" && !ev.allDay && ev.endAt != null)
  .map((ev) => (ev.endAt! + MAKEUP_OPENS_SEC) * 1000));
let reread: ReturnType<typeof setTimeout> | undefined;
function planReread(): void {
  clearTimeout(reread);
  reread = undefined;
  if (!pageActive.value || !ticketsEnabled.value) return;
  const now = liveServerNowMs();
  // ticketsReadAt is on this device's clock; the openings are on the server's.
  const readAt = ticketsReadAt.value + now - Date.now();
  if (ticketsReadAt.value && makeupOpenings.value.some((at) => at > readAt && at <= now)) void loadTicketFolder();
  const next = Math.min(...makeupOpenings.value.filter((at) => at > now));
  if (Number.isFinite(next)) reread = setTimeout(planReread, Math.min(next - now, REREAD_AT_MOST_MS));
}
watch([pageActive, ticketsEnabled, makeupOpenings], planReread, { immediate: true });

// The folder open in sight has the tickets of the month it shows looked at, not while the check-in covers it.
watch([agendaMode, pageActive, ticketFolder, viewYear, viewMonth, staged], ([mode, active]) => {
  if (mode !== "tickets" || !active || staged.value) return;
  const month = `${viewYear.value}-${String(viewMonth.value).padStart(2, "0")}`;
  markTicketsSeen((t) => ticketDate(t).startsWith(month));
}, { immediate: true });

const modeTabs = ref<ComponentPublicInstance>();
/** The 票夹 key, which stubs torn off the cards fly to. */
function ticketKey(): HTMLElement | null {
  const at = MODE_TABS.value.findIndex((t) => t.id === "tickets");
  const el = modeTabs.value?.$el as HTMLElement | undefined;
  return at < 0 ? null : el?.querySelectorAll<HTMLElement>("button[role=tab]")[at] ?? null;
}
function onStubTear(id: string): void {
  stubsInFlight.value = new Set(stubsInFlight.value).add(id);
}
function onStubLanded(id: string): void {
  if (!stubsInFlight.value.has(id)) return;
  const left = new Set(stubsInFlight.value);
  left.delete(id);
  stubsInFlight.value = left;
  void nextTick(() => bump(ticketKey()?.querySelector("small")));
}

onMounted(() => {
  void loadLiveCalendar();
  startClock();
});
onActivated(() => {
  void loadLiveCalendar();
  startClock();
  arrive();
});
onDeactivated(() => {
  stopClock();
  // Whatever was moving is put at its end; a stage whose check-in is done does not wait for the next visit.
  stage.value?.finish();
  clearTimeout(landTimer);
  clearTimeout(unfoldTimer);
  landing.value = false;
  unfoldFrom.value = null;
  if (staged.value && !checkinWaits.value && !stageBusy && !folding) {
    staged.value = false;
    surfacing.value = false;
  }
});
onBeforeUnmount(() => {
  stopClock();
  clearInterval(progressTimer);
  clearTimeout(reread);
  clearTimeout(copyTimer);
  clearTimeout(foldTimer);
  clearTimeout(landTimer);
  clearTimeout(unfoldTimer);
});
</script>

<template>
  <div
    class="schedule-page" :class="{ calm: reducedMotion, staged, landing, surfacing, leaving: !!unfoldFrom }"
    :style="{ '--fold-ms': `${FOLD_MS}ms`, '--clear-at': `${CLEAR_AT}ms` }"
  >
    <!-- Wide panel (>= 761px): left compact calendar + filters -->
    <aside class="side-col ui-scroll" aria-label="日历与筛选" :inert="staged">
      <section class="cal-card" data-rise>
        <header ref="calHeadEl" class="cal-head">
          <!-- The month is a key: it opens the check-in card, today's while it waits, else this month's record. -->
          <button type="button" class="cal-title" :title="checkinWaits ? '签到' : '签到记录'"
            :aria-label="`${viewYear}年${viewMonth}月，${checkinWaits ? '签到' : '查看签到记录'}`" @click="openCheckinCard">
            <span class="cal-eyebrow" aria-hidden="true">CALENDAR</span>
            <span class="cal-month"><b>{{ viewMonth }}</b>月<small>{{ viewYear }}</small></span>
          </button>
          <div class="cal-nav">
            <button type="button" class="ui-btn small cal-key" aria-label="上个月" title="上个月" @click="stepMonth(-1)">
              <Icon name="back" :size="14" />
            </button>
            <button type="button" class="ui-btn small cal-key today-key" title="回到今天" @click="jumpToday">今</button>
            <button type="button" class="ui-btn small cal-key" aria-label="下个月" title="下个月" @click="stepMonth(1)">
              <Icon name="forward" :size="14" />
            </button>
          </div>
        </header>

        <div ref="calSheetEl" class="cal-sheet">
          <ol class="weekdays" aria-hidden="true">
            <li v-for="(w, i) in WEEKDAY_SHORT" :key="w" :class="{ weekend: i >= 5 }">{{ w }}</li>
          </ol>
          <div class="month-grid" role="grid" aria-label="月历">
            <button
              v-for="cell in monthWeeks"
              :key="cell.date"
              type="button"
              class="day-cell"
              :class="{
                out: !cell.inMonth,
                past: cell.date < todayKey,
                on: agendaMode === 'tickets' ? !!dayStubs.get(cell.date)?.got : !!cell.count && cell.date >= todayKey,
                lit: cell.lit,
                today: cell.isToday,
                selected: cell.isSelected,
                weekend: cell.isWeekend,
                'has-live': cell.hasLive,
                festival: agendaMode !== 'tickets' && !!cell.festival,
                due: cell.date === dueDate && !staged,
              }"
              :data-date="cell.date"
              :title="whoNames(cell) || undefined"
              :aria-pressed="cell.isSelected"
              :aria-label="`${cell.date === dueDate ? '签到，' : ''}${cell.month}月${cell.day}日${cell.count ? `，${cell.count} 场日程` : ''}${cell.who.length ? `，${whoNames(cell)}` : ''}${cell.festival ? `，${cell.festival}` : ''}`"
              @click="pressDay(cell.date)"
            >
              <span class="day-num">{{ cell.day }}</span>
              <span class="marks" aria-hidden="true">
                <b v-if="cell.date === dueDate && !staged" class="who">签到</b>
                <template v-else-if="agendaMode === 'tickets'"><i v-if="dayStubs.get(cell.date)?.got" class="day-ticket"></i></template>
                <b v-else-if="cell.festival" class="day-mark">{{ cell.festival }}</b>
                <span v-else class="dots"><i v-for="id in cell.who" :key="id" :style="{ background: dotOf(id) }"></i></span>
              </span>
            </button>
          </div>
          <NextUp
            v-if="nextUp" v-bind="nextUp" class="next-up" :members="membersMap" :today-key="todayKey" :now-sec="nowSec"
            @click="selectDay(toScheduleDateKey(nextUp.event.startAt, settings.scheduleZone))"
          />
          <!-- The check-in card opened out of the small calendar: today's while it waits, else the month's record. -->
          <div class="cal-foot">
            <span v-if="checkedDays !== null" class="checked-days">已签<b>{{ checkedDays }}</b>天</span>
            <button type="button" class="ui-btn small" :disabled="!online" @click="openCheckinCard">
              <Icon name="expand" :size="13" />{{ checkinWaits ? "签到" : "签到卡" }}
            </button>
          </div>
        </div>
      </section>

      <section class="filter-card" data-rise aria-label="日程筛选">
        <SegTabs v-model="category" :tabs="CATEGORY_TABS" label="日程分类" class="cat-tabs" />
        <div class="chips">
          <button
            v-for="m in MEMBER_CHIPS"
            :key="m.id"
            type="button"
            class="ui-chip"
            :class="{ on: selectedMembers.includes(m.id) }"
            :aria-pressed="selectedMembers.includes(m.id)"
            @click="toggleMemberChip(m.id)"
          >
            <i :style="{ background: m.color }" aria-hidden="true"></i>
            <span>{{ m.label }}</span>
          </button>
          <button
            type="button"
            class="ui-chip follow-chip"
            :class="{ on: onlyFollowed }"
            :aria-pressed="onlyFollowed"
            @click="onlyFollowed = !onlyFollowed"
          >
            <Icon name="star5" :size="12" />
            <span>只看关注</span>
          </button>
          <button v-if="hasActiveFilter" type="button" class="ui-btn small ghost clear-filter" aria-label="重置" title="重置" @click="clearFilters">
            <Icon name="close" :size="13" />
          </button>
        </div>
      </section>
    </aside>

    <!-- Narrow panel (<= 760px): compact week strip + inline filters -->
    <section class="narrow-top" aria-label="周历与筛选" :inert="staged">
      <div class="week-strip-card">
        <div class="week-strip-head">
          <b class="week-month">{{ viewYear }}年{{ viewMonth }}月</b>
          <div class="week-nav">
            <button type="button" class="ui-btn small ghost icon-only" aria-label="上一周" @click="stepWeek(-1)">
              <Icon name="back" :size="14" />
            </button>
            <button type="button" class="ui-btn small" @click="jumpToday">今天</button>
            <button type="button" class="ui-btn small ghost icon-only" aria-label="下一周" @click="stepWeek(1)">
              <Icon name="forward" :size="14" />
            </button>
          </div>
        </div>
        <div class="week-cells">
          <button
            v-for="cell in weekCells"
            :key="cell.date"
            type="button"
            class="week-cell"
            :class="{
              past: cell.date < todayKey,
              lit: cell.lit,
              today: cell.isToday,
              selected: cell.isSelected,
              weekend: cell.isWeekend,
              'has-live': cell.hasLive,
              festival: agendaMode !== 'tickets' && !!cell.festival,
            }"
            :aria-pressed="cell.isSelected"
            @click="selectDay(cell.date)"
          >
            <span class="week-wd">{{ cell.weekdayShort }}</span>
            <span class="week-num">{{ cell.day }}</span>
            <span class="marks" aria-hidden="true">
              <template v-if="agendaMode === 'tickets'"><i v-if="dayStubs.get(cell.date)?.got" class="day-ticket"></i></template>
              <b v-else-if="cell.festival" class="day-mark">{{ cell.festival }}</b>
                <span v-else class="dots"><i v-for="id in cell.who" :key="id" :style="{ background: dotOf(id) }"></i></span>
            </span>
          </button>
        </div>
      </div>

      <div class="narrow-filters">
        <SegTabs v-model="category" :tabs="CATEGORY_TABS" label="日程分类" class="cat-tabs compact" />
        <div class="chips inline-chips">
          <button
            v-for="m in MEMBER_CHIPS"
            :key="m.id"
            type="button"
            class="ui-chip"
            :class="{ on: selectedMembers.includes(m.id) }"
            :aria-pressed="selectedMembers.includes(m.id)"
            @click="toggleMemberChip(m.id)"
          >
            <i :style="{ background: m.color }" aria-hidden="true"></i>
            <span>{{ m.label }}</span>
          </button>
          <button
            type="button"
            class="ui-chip follow-chip"
            :class="{ on: onlyFollowed }"
            :aria-pressed="onlyFollowed"
            @click="onlyFollowed = !onlyFollowed"
          >
            <Icon name="star5" :size="12" />
            <span>只看关注</span>
          </button>
          <button v-if="hasActiveFilter" type="button" class="ui-btn small ghost clear-filter" @click="clearFilters">
            重置
          </button>
        </div>
      </div>
    </section>

    <!-- Agenda column -->
    <section class="agenda-col" aria-label="日程列表" :inert="staged">
      <header class="agenda-head">
        <div class="agenda-heading">
          <h3 class="agenda-title">{{ agendaTitle }}</h3>
          <span v-if="agendaMode === 'day' && selectedDate === todayKey" class="ui-tag today-tag">今天</span>
          <small class="agenda-count">{{ agendaCount }} {{ agendaMode === "tickets" ? "张" : "场" }}</small>
          <span v-if="agendaMode === 'tickets' && folderFull" class="ui-tag today-tag all-in">全勤</span>
        </div>
        <div class="agenda-tools">
          <SegTabs ref="modeTabs" v-model="agendaMode" :tabs="MODE_TABS" label="视图模式" class="mode-tabs" />
          <button
            type="button"
            class="ui-btn small"
            :disabled="liveCalendar.loading"
            aria-label="刷新日程"
            title="刷新日程"
            @click="refresh"
          >
            <Icon name="refresh" :size="13" :class="{ spin: liveCalendar.loading && !reducedMotion }" />
            <span>刷新</span>
          </button>
          <button
            type="button"
            class="ui-btn small"
            :class="{ on: reminderOpen }"
            @click="reminderOpen = true"
          >
            <Icon name="bell" :size="13" />
            <span>提醒设置</span>
            <em v-if="reminderCount > 0" class="tool-badge">{{ reminderCount }}</em>
          </button>
        </div>
      </header>

      <div ref="agendaScrollEl" class="agenda-scroll ui-scroll">
        <div v-if="liveCalendar.snapshot?.stale" class="stale-bar" role="status">
          <Icon name="info" :size="14" />
          <span>当前为缓存日程</span>
          <button type="button" class="ui-btn small ghost" :disabled="liveCalendar.loading" @click="refresh">
            重新同步
          </button>
        </div>

        <div v-if="liveCalendar.error" class="ui-error banner-err" role="alert">
          <span class="err-text">{{ liveCalendar.error }}</span>
          <button type="button" class="ui-btn small" :disabled="liveCalendar.loading" @click="refresh">重试</button>
        </div>

        <div v-if="linkErrorUrl" class="ui-error banner-err" role="alert">
          <span class="err-text">无法打开链接：{{ linkErrorUrl }}</span>
          <span class="err-acts">
            <button type="button" class="ui-btn small" @click="copyFailedLink">
              <Icon :name="linkCopied ? 'check' : 'copy'" :size="13" />
              {{ linkCopied ? "已复制" : "复制链接" }}
            </button>
            <button type="button" class="ui-btn small ghost icon-only" aria-label="关闭提示" @click="linkErrorUrl = ''">
              <Icon name="close" :size="13" />
            </button>
          </span>
        </div>

        <!-- The view picked under the heading: the one shown goes out away from the key pressed, and the new one comes in
             from its side (viewDirTo). Without motion it is swapped at once: out-in with no transition to wait for
             would re-render inside its own patch, so then the default mode is used. -->
        <Transition
          name="view" :mode="viewMotion ? 'out-in' : 'default'" :css="viewMotion"
          @before-leave="onViewBeforeLeave" @before-enter="onViewBeforeEnter"
        >
          <div :key="agendaMode" class="agenda-view">
            <TicketFolder
              v-if="agendaMode === 'tickets'" ref="folderEl" :year="viewYear" :month="viewMonth" :entries="folderList"
              :events="allEvents" :now-sec="nowSec" :page-active="pageActive" :seek="folderSeek" @makeup="makeupFor = $event"
            />
            <p v-else-if="liveCalendar.loading && !liveCalendar.snapshot" class="ui-empty">加载中…</p>

            <!-- Single-day mode -->
            <template v-else-if="agendaMode === 'day'">
              <div v-if="!dayAgenda.dayEvents.length" class="empty-well">
                <span>{{ hasActiveFilter ? "当前筛选下当天无排播" : "当天暂无排播" }}</span>
                <button v-if="hasActiveFilter" type="button" class="ui-btn small" @click="clearFilters">查看全部</button>
              </div>
              <!-- One list, so that a card keeps itself (and the stub it is tearing off) as its broadcast ends. -->
              <div v-if="dayList.length" class="ticket-list">
                <template v-for="row in dayList" :key="row.key">
                  <h4 v-if="'head' in row" class="ui-label">
                    <span>{{ row.head }}</span>
                    <small>{{ row.count }}</small>
                  </h4>
                  <LiveTicketCard
                    v-else
                    :event="row.event"
                    :members="membersMap"
                    :reactions="calendarReactions.get(row.event.id)"
                    :now-sec="nowSec"
                    :page-active="pageActive"
                    :show-date="row.after"
                    :stub="stubOf.get(row.event.id)"
                    :offer="offerOf.get(row.event.id)"
                    :progress="ticketProgress.get(row.event.id)"
                    :ticket-key="ticketKey"
                    @find="seekTicket"
                    @tear="onStubTear"
                    @landed="onStubLanded"
                    @select="openDetail"
                    @link-error="onLinkError"
                    @manage-follow="reminderOpen = true"
                  />
                </template>
              </div>
            </template>

            <!-- Week agenda mode -->
            <template v-else>
              <WeekAgenda
                v-if="weekEventTotal" :days="weekAgenda" :today-key="todayKey" :members="membersMap" :now-sec="nowSec"
                @select="openDetail" @day="openDay"
              />
              <template v-else>
                <div class="empty-well">
                  <span>{{ hasActiveFilter ? "当前筛选下本周无排播" : "本周暂无排播" }}</span>
                  <button v-if="hasActiveFilter" type="button" class="ui-btn small" @click="clearFilters">查看全部</button>
                </div>
                <section v-if="upcomingAfterWeek.length" class="after-section">
                  <h4 class="ui-label">
                    <span>之后</span>
                    <small>{{ upcomingAfterWeek.length }}</small>
                  </h4>
                  <div class="ticket-list">
                    <LiveTicketCard
                      v-for="item in upcomingAfterWeek"
                      :key="item.event.id"
                      :event="item.event"
                      :members="membersMap"
                      :reactions="calendarReactions.get(item.event.id)"
                      :now-sec="nowSec"
                      :page-active="pageActive"
                      show-date
                      @select="openDetail"
                      @link-error="onLinkError"
                      @manage-follow="reminderOpen = true"
                    />
                  </div>
                </section>
              </template>
            </template>
          </div>
        </Transition>
      </div>
    </section>

    <ScheduleDetailModal
      v-if="detailEvent"
      :event="detailEvent"
      :members="membersMap"
      :now-sec="nowSec"
      @close="closeDetail"
      @manage-follow="openReminderFromDetail"
    />
    <ScheduleReminderDialog v-if="reminderOpen" :now-sec="nowSec" @close="reminderOpen = false" />

    <Modal v-if="makeupFor" title="补票" heading @close="makeupFor = null">
      <div class="makeup-sheet">
        <p class="makeup-what"><b>{{ formatShortDate(ticketDate(makeupFor)) }}</b>{{ liveTitle(makeupFor.title) }}</p>
        <div class="makeup-actions">
          <button type="button" class="ui-btn" @click="makeupFor = null">取消</button>
          <button type="button" class="ui-btn primary" :disabled="ticketBuying || ticketsLoading" @click="confirmMakeup">
            补票<small><Icon name="shard" :size="11" />{{ makeupFor.price }}</small>
          </button>
        </div>
      </div>
    </Modal>

    <!-- While today's check-in waits: the calendar card at full size, folded into the small one once it is done. -->
    <CheckinStage
      v-if="staged" ref="stage" :from="unfoldFrom" :review="reviewing" :record="reviewing ? recordOf(reviewing) : null"
      @busy="onStageBusy" @signed="onSigned" @month="turnReview" @close="closeStage()"
    />
  </div>
</template>

<style scoped>
.schedule-page {
  position: relative;
  height: 100%;
  box-sizing: border-box;
  display: flex;
  gap: 16px;
  padding: 12px 20px 18px 16px;
  overflow: hidden;
}

.narrow-top {
  display: none;
}

/* ---- Left column (wide layout >= 761px) */
.side-col {
  flex: none;
  width: 268px;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 2px 2px 6px;
  box-sizing: border-box;
}

.cal-card,
.filter-card {
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}

.cal-head {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px;
  border-radius: var(--radius-l) var(--radius-l) 0 0;
  background: var(--grad-sky);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  overflow: hidden;
}
.cal-head::after {
  content: "";
  position: absolute;
  inset: 0;
  background: #fff;
  --paper: 0;
  opacity: 0.24;
  pointer-events: none;
  mask:
    url("../assets/patterns/halftone.svg") 0 -24px / 220px 110px repeat-x,
    linear-gradient(90deg, transparent 36%, #000 78%);
  mask-composite: intersect;
}
/* The Aulos look: a night band (ui/tokens.css), its dots in coral. */
:root[data-theme="aulos"] .cal-head {
  background: var(--night-band);
  --paper: 1;
  box-shadow: var(--night-band-rim);
}
:root[data-theme="circus"] .cal-head {
  background: var(--velvet-band);
  --paper: 1;
  box-shadow: var(--velvet-band-rim);
}
:root[data-theme="aulos"] .cal-head::after {
  background: var(--night-band-dots);
  opacity: 0.18;
}
:root[data-theme="circus"] .cal-head::after {
  background: var(--rose-gold-ink);
  opacity: 0.18;
}
:root[data-theme="circus"] .cal-eyebrow,
:root[data-theme="circus"] .cal-month small {
  color: var(--on-ink);
}
/* The full Aulos look: scan lines instead of the dots (ui/tokens.css). */
:root[data-brand="aulos"] .cal-head::after {
  -webkit-mask: var(--scan-lines), linear-gradient(90deg, transparent 36%, #000 78%);
  mask: var(--scan-lines), linear-gradient(90deg, transparent 36%, #000 78%);
  -webkit-mask-composite: source-in;
  mask-composite: intersect;
  opacity: 0.14;
  animation: night-scan 1.6s steps(4, end) infinite;
}
:root[data-brand="aulos"] .calm .cal-head::after {
  animation: none;
}
.cal-title,
.cal-nav {
  position: relative;
  z-index: 1;
}
.cal-title {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: translate var(--dur-fast) var(--ease-out), filter var(--dur-fast) var(--ease-out);
}
.cal-title:hover {
  translate: 0 -1px;
  filter: brightness(1.06);
}
.cal-title:active {
  translate: 0 1px;
}
.cal-title:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 3px;
  border-radius: var(--radius-s);
}
.cal-eyebrow {
  font: 800 10px/1 var(--font-latin);
  letter-spacing: 0.22em;
  color: var(--ink);
  opacity: 0.72;
}
.cal-month {
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: 2px;
  font: 800 var(--fs-strong)/1 var(--font);
  color: #fff;
  white-space: nowrap;
}
.cal-month b {
  font: 800 34px/0.86 var(--font-latin);
  font-variant-numeric: tabular-nums;
}
.cal-month small {
  margin-left: 6px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  letter-spacing: 0.06em;
  color: var(--ink);
}
.cal-nav {
  display: flex;
  align-items: center;
  gap: 4px;
}
.cal-key {
  --key-lip: var(--c-600);
  --key-lip-h: 2px;
  min-width: 26px;
  height: 26px;
  padding: 0 5px;
}
.today-key {
  color: var(--coral-ink);
}

.cal-sheet {
  padding: 10px 10px 12px;
}
.next-up {
  margin-top: 10px;
}
.cal-foot {
  display: flex;
  align-items: center;
  margin-top: 8px;
}
.cal-foot > .ui-btn {
  margin-left: auto;
}
/* As the check-in card counts them. */
.checked-days {
  display: flex;
  align-items: baseline;
  gap: 4px;
  padding-left: 4px;
  font: 800 var(--fs-label)/1 var(--font);
  color: var(--ink);
}
.checked-days b {
  font: 800 var(--fs-section)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--coral-ink);
}
.weekdays {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 3px;
  margin: 0 0 4px;
  padding: 0;
  list-style: none;
}
.weekdays li {
  text-align: center;
  font: 800 var(--fs-caption)/1.2 var(--font);
  color: var(--ink-3);
}
.weekdays .weekend {
  color: var(--coral-ink);
}
.month-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  /* As tall for every month: the rows share it, up to the height of a card. */
  grid-auto-rows: minmax(0, 54px);
  align-content: space-between;
  gap: 3px;
  height: 240px;
}
/* A day with something still to come is a tile, its number dark. The days gone by have none, and are faint. */
.day-cell {
  position: relative;
  min-height: 0;
  padding: 0;
  box-sizing: border-box;
  border: 0;
  border-radius: var(--radius-key-s);
  background: transparent;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  color: var(--ink-2);
  cursor: pointer;
  transition: transform var(--dur-fast), background var(--dur-fast);
}
.day-cell.on {
  background: var(--c-100);
  --paper: 1;
}
.day-cell.past:not(.on, .selected) .day-num {
  opacity: 0.62;
}
.day-cell.lit {
  color: var(--ink);
}
.day-cell.out {
  visibility: hidden;
}
.day-num {
  font: 800 var(--fs-number)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
}
.day-cell:hover:not(.selected, .due, .festival) {
  background: var(--c-200);
}
.day-cell.today:not(.selected, .due) {
  background: var(--c-200);
  color: var(--coral-ink);
}
.day-cell.selected:not(.due) {
  background: var(--pick);
  --paper: 0;
  box-shadow: 0 2px 0 var(--pick-lip);
  color: var(--pick-ink);
}
/* Under the number: who is on, or what the day celebrates. */
.marks {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 11px;
}
.day-mark {
  font: 800 11px/1 var(--font);
  color: var(--coral-ink);
  white-space: nowrap;
}
.week-cell.selected .day-mark {
  color: inherit;
}
.who {
  font: 700 11px/1 var(--font);
  white-space: nowrap;
}
/* A dot in the colour of each member on, in the order and the colours of the filters below: in one row up to four, five in
 * two. */
.dots {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 3px 2px;
  width: 26px;
}
.dots:has(> :nth-child(5)) {
  width: 19px;
}
.dots > i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
}
.past:not(.selected) .dots {
  opacity: 0.5;
}
.selected .dots > i {
  box-shadow: 0 0 0 1px #fff;
}
.week-cell .dots {
  flex-wrap: nowrap;
  gap: 3px;
  width: auto;
}
/* Room for two rows on every day, so that the numbers of a week stand level. */
.day-cell .marks {
  align-items: flex-start;
  height: 13px;
}
.week-cell .marks {
  gap: 3px;
}
.day-cell.selected .day-mark {
  color: inherit;
}
/* A show that celebrates something (六周年, 生日会): in the show's red and gold. */
.day-cell.festival:not(.selected, .due),
.week-cell.festival:not(.selected) {

  background: #7E1F2C;
  --paper: 0;
  color: #FFE3A6;
}
.day-cell.festival:not(.selected) .day-mark,
.week-cell.festival:not(.selected) :is(.day-mark, .week-num, .week-wd) {
  color: inherit;
}
/*
 * The day whose check-in waits, while the stage is not up (the page opened for the tickets, or the day turned while it
 * was read): a small sealed card, the stage's card in little, that opens the stage out of the calendar. Like the card
 * it is a coral key with an inner rule that breathes and catches a band of light; selected or not, it stays sealed.
 */
.day-cell.due {
  --lip: 2px;
  overflow: hidden;
  background: linear-gradient(180deg, var(--c-400), var(--c-500));
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 var(--lip) 0 var(--c-600), 0 0 0 0 rgba(var(--c-500-rgb), 0);
  animation: due-breathe 2.8s var(--ease-in-out) infinite;
}
/* Its inner rule. */
.day-cell.due::before {
  content: "";
  position: absolute;
  inset: 3px;
  border-radius: 5px;
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.6);
  pointer-events: none;
}
.day-cell.due :is(.day-num, .who) {
  color: #fff;
}
.day-cell.due::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(105deg, transparent 38%, rgb(255 255 255 / 0.55) 50%, transparent 62%) 160% 0 / 260% 100% no-repeat;
  animation: due-sheen 3.2s var(--ease-in-out) infinite;
  pointer-events: none;
}
.day-cell.due:hover {
  --lip: 3px;
  transform: translateY(-1px);
  background: linear-gradient(180deg, color-mix(in oklab, var(--c-400) 70%, #fff), var(--c-400));
  --paper: 0;
}
.day-cell.due:active {
  --lip: 0px;
  transform: translateY(2px);
  transition-duration: var(--dur-press);
}
@keyframes due-breathe {
  50% { box-shadow: 0 var(--lip) 0 var(--c-600), 0 0 10px 1px rgba(var(--c-500-rgb), 0.55); }
}
@keyframes due-sheen {
  0%, 55% { background-position: 160% 0; }
  100% { background-position: -60% 0; }
}
/* While the folder shows, a day with a ticket held: a coral ticket in little, notched at both ends, where the day's
 * mark was. How many and which are in the folder; days with one to make up for are not marked. */
.marks > .day-ticket {
  width: 15px;
  height: 9px;
  align-self: center;
  border-radius: 1px;
  background: var(--c-500);
  --paper: 0;
  -webkit-mask: radial-gradient(circle 2.2px at 0 50%, transparent 95%, #000), radial-gradient(circle 2.2px at 100% 50%, transparent 95%, #000);
  -webkit-mask-composite: source-in;
  mask: radial-gradient(circle 2.2px at 0 50%, transparent 95%, #000), radial-gradient(circle 2.2px at 100% 50%, transparent 95%, #000);
  mask-composite: intersect;
}
.calm .day-cell.due,
.calm .day-cell.due::after {
  animation: none;
}
:is(.day-cell, .week-cell).selected .marks > .day-ticket {
  background: #fff;
  box-shadow: none;
}
/*
 * ---- Under the check-in stage (schedule/CheckinStage.vue) the page stays laid out but unseen, for the stage to fold
 * into. Opening the stage out of the small calendar fades the page under it; folding it brings the page back: the small
 * calendar as the stage clears off it (--clear-at), the filters and the schedule as it lands (--fold-ms), the schedule
 * from the right.
 */
.staged:not(.landing, .surfacing) > :is(.side-col, .narrow-top, .agenda-col) {
  opacity: 0;
}
.leaving > :is(.side-col, .narrow-top, .agenda-col) {
  transition: opacity 200ms var(--ease-in);
}
.landing .cal-card {
  animation: land-show 120ms linear calc(var(--clear-at) - 60ms) backwards;
}
.landing .filter-card {
  animation: land-rise 420ms var(--ease-out) calc(var(--fold-ms) - 40ms) backwards;
}
.landing :is(.agenda-col, .narrow-top) {
  animation: land-in 520ms var(--ease-out) calc(var(--fold-ms) - 200ms) backwards;
}
@keyframes land-show {
  from { opacity: 0; }
}
@keyframes land-rise {
  from { opacity: 0; transform: translateY(10px); }
}
@keyframes land-in {
  from { opacity: 0; transform: translateX(32px); }
}

.makeup-sheet {
  display: grid;
  gap: 14px;
  min-width: 260px;
}
.makeup-what {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 0;
  font: 800 var(--fs-strong)/1.3 var(--font);
}
.makeup-what b {
  font: 800 20px/1 var(--font-latin);
  color: var(--coral-ink);
}
.makeup-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.makeup-actions small {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: 6px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  opacity: 0.9;
}

.filter-card {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cat-tabs :deep(button) {
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  font-size: var(--fs-label);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chips .ui-chip > i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
/* Four to a row, beside a scrollbar too. */
.filter-card .ui-chip {
  padding: 0 7px;
}
.filter-card .clear-filter {
  width: 28px;
  min-width: 0;
  padding: 0;
}
.follow-chip.on :deep(path) {
  fill: currentColor;
}
.clear-filter {
  margin-left: auto;
}

/* ---- Right column: fixed agenda header + independent scroll */
.agenda-col {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.agenda-head {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 2px;
}
.agenda-heading {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.agenda-title {
  margin: 0;
  font: 800 var(--fs-section)/1.15 var(--font);
  color: var(--ink);
  white-space: nowrap;
}
.today-tag {
  --tag-bg: var(--c-500);
  --paper: 0;
  --tag-fg: var(--ink);
  align-self: center;
}
/* Every member broadcast of the month held: the tag pops in after the count. */
.all-in {
  animation: all-in 360ms var(--ease-pop) both;
}
@keyframes all-in {
  from { opacity: 0; scale: 0.6; }
}
.calm .all-in {
  animation: none;
}
.agenda-count {
  font: 800 var(--fs-strong)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--coral-ink);
  white-space: nowrap;
}
.agenda-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.mode-tabs :deep(button) {
  min-width: 56px;
  height: 30px;
  padding: 0 11px;
  font-size: var(--fs-label);
}
/* On the 票夹 key: tickets earned and not yet looked at in the folder, as the badge by 提醒设置. */
.agenda-tools .mode-tabs :deep(small) {
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  box-sizing: border-box;
  border-radius: 8px;
  background: var(--c-500);
  --paper: 0;
  color: var(--ink);
  font: 800 11px/16px var(--font-latin);
  text-align: center;
  opacity: 1;
}
.tool-badge {
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  box-sizing: border-box;
  border-radius: 8px;
  background: var(--c-500);
  --paper: 0;
  color: var(--ink);
  font: 800 11px/16px var(--font-latin);
  font-style: normal;
  text-align: center;
}

.agenda-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* A view sliding in from the side does not bring up a sideways scrollbar. */
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 2px 4px 14px 2px;
}
.agenda-view {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
/* Switching the view: the one shown goes out away from the key pressed, the new one comes in from its side (--dir is
 * 1 for a key to the right, -1 for one to the left). */
.view-leave-active {
  pointer-events: none;
  transition: opacity var(--dur-fast) linear, transform var(--dur-fast) var(--ease-in);
}
.view-enter-active {
  transition: opacity var(--dur-base) var(--ease-out), transform var(--dur-slow) var(--ease-out);
}
.view-leave-to {
  opacity: 0;
  transform: translateX(calc(var(--dir, 1) * -18px));
}
.view-enter-from {
  opacity: 0;
  transform: translateX(calc(var(--dir, 1) * 18px));
}

.stale-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px 6px 12px;
  border-radius: var(--radius-m);
  background: var(--c-100);
  --paper: 1;
  color: var(--ink-2);
  font: 700 var(--fs-label)/1.3 var(--font);
}
.stale-bar :deep(svg) {
  color: var(--warn);
}
.stale-bar .ui-btn {
  margin-left: auto;
}

.banner-err {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0;
  padding: 8px 10px 8px 12px;
}
.err-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.err-acts {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.icon-only {
  width: 28px;
  padding: 0;
}

.ticket-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ticket-list > .ui-label {
  margin: 6px 0 -2px;
}
.ticket-list > .ui-label:first-child {
  margin-top: 0;
}

.empty-well {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 26px 16px;
  border-radius: var(--radius-l);
  background: var(--c-100);
  --paper: 1;
  color: var(--ink-3);
  font: 700 var(--fs-body)/1.3 var(--font);
}

.after-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.after-section .ui-label {
  margin-bottom: 0;
}
.spin {
  animation: spin 900ms linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.calm .cal-key,
.calm .day-cell,
.calm .week-cell {
  transition: none;
}

/* ---- Narrow layout (<= 880px): compact week strip single-column */
@container panel (max-width: 880px) {
  .schedule-page {
    flex-direction: column;
    gap: 10px;
    padding: 8px 14px 14px 12px;
  }
  .side-col {
    display: none;
  }
  .narrow-top {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .week-strip-card {
    padding: 8px 10px 10px;
    border-radius: var(--radius-l);
    background: var(--surface);
    --paper: 1;
    color: var(--ground-ink, currentColor);
    box-shadow: var(--shadow-paper);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .week-strip-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .week-month {
    font: 800 var(--fs-strong)/1 var(--font);
    color: var(--ink);
  }
  .week-nav {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .week-cells {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 4px;
  }
  .week-cell {
    position: relative;
    height: 56px;
    box-sizing: border-box;
    padding: 6px 2px 2px;
    border: 0;
    border-radius: var(--radius-key-s);
    background: transparent;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    color: var(--ink-3);
    cursor: pointer;
  }
  .week-cell.lit,
  .week-cell.selected {
    color: var(--ink);
  }
  .week-cell:hover:not(.selected) {
    background: var(--c-100);
    --paper: 1;
  }
  .week-cell.today:not(.selected) {
    background: var(--c-100);
    --paper: 1;
  }
  .week-cell.selected {
    background: var(--c-500);
    --paper: 0;
    box-shadow: 0 2px 0 var(--c-600);
  }
  .week-wd {
    font: 800 10px/1 var(--font);
    color: var(--ink-3);
  }
  .week-cell.weekend:not(.selected, .festival) .week-wd,
  .week-cell.today:not(.selected) .week-num {
    color: var(--coral-ink);
  }
  .week-cell.selected .week-wd {
    color: var(--ink);
  }
  .week-num {
    font: 800 var(--fs-number)/1 var(--font-latin);
    font-variant-numeric: tabular-nums;
  }
  .narrow-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .inline-chips {
    flex: 1;
    min-width: 0;
  }
  .agenda-title {
    font-size: var(--fs-number);
  }
}
:root[data-theme="aulos"] .day-cell.on:not(.today, .selected, .festival, .due) {
  background: color-mix(in srgb, #fff 13%, var(--surface));
}
:root[data-theme="circus"] .cal-key {
  --key-lip: var(--c-900);
}
:root[data-theme="circus"] .day-cell.today:not(.selected, .due),
:root[data-theme="circus"] .week-cell.today:not(.selected) {
  background: var(--c-100);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .day-cell.selected:not(.due),
:root[data-theme="circus"] .week-cell.selected {
  background: var(--velvet);
  box-shadow: 0 2px 0 var(--c-900), inset 0 1px 0 var(--rose-gold-edge);
  color: var(--surface);
}
:root[data-theme="circus"] .week-cell.selected .week-wd {
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] :is(.day-cell, .week-cell).selected .marks > .day-ticket {
  background: var(--rose-gold-ink);
}
:root[data-theme="circus"] .day-cell.due {
  background: var(--velvet-band);
  box-shadow: 0 var(--lip) 0 var(--c-900), 0 0 0 0 rgba(var(--c-900-rgb), 0);
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .day-cell.due::before {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .day-cell.due :is(.day-num, .who) {
  color: var(--rose-gold-ink);
}
:root[data-theme="circus"] .day-cell.due:hover {
  background: linear-gradient(180deg, var(--c-700), var(--velvet));
}
:root[data-theme="circus"] .marks > .day-ticket {
  background: var(--c-700);
}
:root[data-theme="circus"] .today-tag {
  --tag-bg: var(--velvet);
  --tag-fg: var(--surface);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .agenda-tools .mode-tabs :deep(small),
:root[data-theme="circus"] .tool-badge {
  background: var(--c-700);
  color: var(--surface);
}
</style>
