import { liveTitle } from "../../calendar/title";
import {
  DEFAULT_CALENDAR_MEMBERS,
  type CalendarEventItem,
  type CalendarMember,
  type CalendarWindow,
} from "../../calendar/types";
import { isAllowedLiveUrl, primaryLiveUrl } from "../../calendar/links";
import { formatDateKey, formatScheduleTime, hasBeijingOffset, toScheduleDateKey, type ScheduleZone } from "../../calendar/time";
import { MEMBER_COLORS, MEMBER_NAMES } from "../../characterMeta";
import { FACE_ORDER, festivalOf } from "./memberLook";

export { formatDateKey, formatScheduleTime, toScheduleDateKey, type ScheduleZone } from "../../calendar/time";

/** Lead window before stream start during which a ticket enters the "live" state (15 min). */
export const PRE_LIVE_LEAD_SEC = 900;

/** Weekday short labels, Monday first. */
export const WEEKDAY_SHORT = ["一", "二", "三", "四", "五", "六", "日"] as const;

/** Weekday labels with prefix, Monday first. */
export const WEEKDAY_NAMES = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;

/** A group stream (团播) is drawn in A-SOUL's three members' colours only: 嘉然, 乃琳, 贝拉, in MEMBER_NAMES order. */
const GROUP_MEMBER_NAMES: readonly string[] = MEMBER_NAMES.filter((name) => name === "嘉然" || name === "乃琳" || name === "贝拉");

/** Accent colors of a group stream, in GROUP_MEMBER_NAMES order. */
export const GROUP_COLORS: readonly string[] = GROUP_MEMBER_NAMES.map((name) => MEMBER_COLORS[name]!);

/** CSS conic-gradient for a group stream (circular dots and the A-SOUL badge). */
export const GROUP_DOT_BG = `conic-gradient(${GROUP_COLORS.map((c, i, all) => {
  const step = 360 / all.length;
  return `${c} ${i * step}deg ${(i + 1) * step}deg`;
}).join(", ")})`;

/** CSS vertical equal-split ribbon for a group stream (4px bars and chips). */
export const GROUP_BAR_BG = buildVerticalStripe(GROUP_COLORS);

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_EVENT_SPAN_DAYS = 90;

export type TicketState = "live" | "upcoming" | "ended" | "cancelled";
export type ScheduleCategoryFilter = "all" | "live" | "other";

export interface ScheduleFilter {
  category: ScheduleCategoryFilter;
  memberIds: readonly string[];
  onlyFollowed: boolean;
}

export interface CalendarDayCell {
  date: string;
  year: number;
  month: number;
  day: number;
  /** 0 = Monday .. 6 = Sunday. */
  weekday: number;
  weekdayShort: string;
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  isWeekend: boolean;
  /** Non-cancelled events falling on this calendar date. */
  count: number;
  /** What the day celebrates (周年, 生日, 演唱), in the two characters there is room for. Nothing else has a word: a
   *  programme or a group stream is a broadcast like the others. */
  festival: string | null;
  /** The members on that day, in the order they are listed everywhere; "asoul", last, for a group stream. */
  who: string[];
  /** One to look forward to (`CalendarViewOptions.isLit`) is still to come or on. */
  lit: boolean;
  /** Whether this day contains any event currently in the "live" state. */
  hasLive: boolean;
}

export interface UpcomingScheduleItem {
  date: string;
  event: CalendarEventItem;
}

export interface DayAgendaResult {
  date: string;
  dayEvents: CalendarEventItem[];
  upcomingAfter: UpcomingScheduleItem[];
}

/** A row of the day's list: a heading, or a ticket, `after` for one of a later day. */
export type DayRow =
  | { key: string; head: string; count: number }
  | { key: string; event: CalendarEventItem; after: boolean };

export interface WeekAgendaDay {
  date: string;
  weekday: number;
  weekdayName: string;
  shortDate: string;
  isToday: boolean;
  isSelected: boolean;
  isWeekend: boolean;
  events: CalendarEventItem[];
}

export interface CalendarViewOptions {
  zone: ScheduleZone;
  todayKey: string;
  selectedDate: string;
  nowSec: number;
  /** The broadcasts to look forward to: the followed and starred ones, or every one when nothing is followed. */
  isLit: (event: CalendarEventItem) => boolean;
}

function buildVerticalStripe(colors: readonly string[]): string {
  if (colors.length <= 1) return colors[0] ?? "var(--c-400)";
  const n = colors.length;
  const stops = colors.map((c, i) => {
    const start = ((i * 100) / n).toFixed(2);
    const end = (((i + 1) * 100) / n).toFixed(2);
    return `${c} ${start}% ${end}%`;
  });
  return `linear-gradient(180deg, ${stops.join(", ")})`;
}

/** Parses a valid "YYYY-MM-DD" date key; returns null if malformed. */
export function parseDateKey(key: string | null | undefined): { year: number; month: number; day: number } | null {
  if (!key) return null;
  const m = DATE_KEY_RE.exec(key);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day) return null;
  return { year, month, day };
}

/** Shifts a "YYYY-MM-DD" date key by `deltaDays` calendar days. */
export function shiftDateKey(key: string, deltaDays: number): string {
  const p = parseDateKey(key);
  if (!p) return key;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + deltaDays));
  return formatDateKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Covers the inclusive range of displayed dates in the API's Beijing-based window. */
export function calendarRequestWindow(firstDate: string, lastDate: string, zone: ScheduleZone): CalendarWindow {
  const until = shiftDateKey(lastDate, 1);
  if (zone === "beijing") return { from: firstDate, until };

  const localMidnight = (key: string) => {
    const { year, month, day } = parseDateKey(key)!;
    return new Date(year, month - 1, day).getTime() / 1000;
  };
  const firstTimedDate = toScheduleDateKey(localMidnight(firstDate), "beijing");
  const lastTimedDate = toScheduleDateKey(localMidnight(until) - 1, "beijing");
  const timedUntil = shiftDateKey(lastTimedDate, 1);
  return {
    from: firstTimedDate < firstDate ? firstTimedDate : firstDate,
    until: timedUntil > until ? timedUntil : until,
  };
}

/** Shifts (year, month 1..12) by `deltaMonths`. */
export function shiftMonth(year: number, month: number, deltaMonths: number): { year: number; month: number } {
  const d = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

/** Day difference `to - from` between two "YYYY-MM-DD" keys. */
export function diffDateKeys(fromKey: string, toKey: string): number {
  const a = parseDateKey(fromKey);
  const b = parseDateKey(toKey);
  if (!a || !b) return 0;
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86_400_000);
}

/** Weekday of a "YYYY-MM-DD" key, Monday = 0 .. Sunday = 6. */
export function weekdayOfDateKey(key: string): number {
  const p = parseDateKey(key);
  if (!p) return 0;
  return (new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() + 6) % 7;
}

/** Formats "YYYY-MM-DD" as "M月D日". */
export function formatShortDate(key: string): string {
  const p = parseDateKey(key);
  return p ? `${p.month}月${p.day}日` : key;
}

/** Formats "YYYY-MM-DD" as "YYYY年M月D日（周X）". */
export function formatFullDateWithWeekday(key: string): string {
  const p = parseDateKey(key);
  if (!p) return key;
  return `${p.year}年${p.month}月${p.day}日（${WEEKDAY_NAMES[weekdayOfDateKey(key)]}）`;
}

/**
 * Returns every schedule date key ("YYYY-MM-DD") that an event belongs to.
 * For timed events, an exclusive `endAt` resolves its last day via `endAt - 1`
 * so midnight-ending events never bleed into the following day.
 * For all-day events, an exclusive `endDate` (> `startDate`) resolves its last day via `shiftDateKey(endDate, -1)`.
 */
export function eventDateKeys(
  event: Pick<CalendarEventItem, "allDay" | "startAt" | "endAt" | "startDate" | "endDate">,
  zone: ScheduleZone,
): string[] {
  let startKey: string | null = null;
  let endKey: string | null = null;

  if (event.allDay) {
    const startParsed = parseDateKey(event.startDate);
    if (startParsed) {
      startKey = formatDateKey(startParsed.year, startParsed.month, startParsed.day);
      const endParsed = parseDateKey(event.endDate);
      if (endParsed) {
        const rawEnd = formatDateKey(endParsed.year, endParsed.month, endParsed.day);
        endKey = rawEnd > startKey ? shiftDateKey(rawEnd, -1) : startKey;
      } else {
        endKey = startKey;
      }
    } else if (event.startAt != null) {
      startKey = toScheduleDateKey(event.startAt, zone);
      endKey = event.endAt != null && event.endAt > event.startAt
        ? toScheduleDateKey(event.endAt - 1, zone)
        : startKey;
    }
  } else if (event.startAt != null) {
    startKey = toScheduleDateKey(event.startAt, zone);
    endKey = event.endAt != null && event.endAt > event.startAt
      ? toScheduleDateKey(event.endAt - 1, zone)
      : startKey;
  } else if (event.startDate) {
    const startParsed = parseDateKey(event.startDate);
    if (startParsed) {
      startKey = formatDateKey(startParsed.year, startParsed.month, startParsed.day);
      endKey = startKey;
    }
  }

  if (!startKey) return [];
  if (!endKey || endKey < startKey) return [startKey];

  const span = Math.min(MAX_EVENT_SPAN_DAYS - 1, Math.max(0, diffDateKeys(startKey, endKey)));
  const keys: string[] = [];
  for (let i = 0; i <= span; i++) {
    keys.push(shiftDateKey(startKey, i));
  }
  return keys;
}

/** Resolves the effective exclusive end timestamp for a timed event (defaults to startAt + 2h if omitted). */
function effectiveTimedEnd(event: Pick<CalendarEventItem, "startAt" | "endAt">): number | null {
  if (event.startAt == null) return null;
  return event.endAt != null ? event.endAt : event.startAt + 7200;
}

/** Date-only events keep the source calendar's day boundary for relative status. */
function allDayTodayKey(event: Pick<CalendarEventItem, "startDate">, nowSec: number, zone: ScheduleZone): string {
  return toScheduleDateKey(nowSec, parseDateKey(event.startDate) ? "beijing" : zone);
}

/** Computes the four-state ticket status for an event at `nowSec` (Unix seconds). */
export function getTicketState(
  event: Pick<CalendarEventItem, "status" | "allDay" | "startAt" | "endAt" | "startDate" | "endDate">,
  nowSec: number,
  zone: ScheduleZone,
): TicketState {
  if (event.status === "cancelled") return "cancelled";
  if (event.allDay) {
    const keys = eventDateKeys(event, zone);
    const todayKey = allDayTodayKey(event, nowSec, zone);
    if (keys.length > 0) {
      const lastKey = keys[keys.length - 1]!;
      return lastKey < todayKey ? "ended" : "upcoming";
    }
    if (event.endAt != null && nowSec >= event.endAt) return "ended";
    return "upcoming";
  }
  if (event.startAt == null) return "upcoming";
  const end = effectiveTimedEnd(event)!;
  if (nowSec >= end) return "ended";
  if (event.startAt - PRE_LIVE_LEAD_SEC <= nowSec && nowSec < end) return "live";
  return "upcoming";
}

/** Whether a "live"-state timed event is still in its 15-minute pre-start lead window. */
export function isPreLive(
  event: Pick<CalendarEventItem, "status" | "allDay" | "startAt" | "endAt" | "startDate" | "endDate">,
  nowSec: number,
  zone: ScheduleZone,
): boolean {
  return getTicketState(event, nowSec, zone) === "live" && event.startAt != null && nowSec < event.startAt;
}

/** Produces a compact Chinese status / countdown label for a ticket. */
export function formatTicketStatus(
  event: Pick<CalendarEventItem, "kind" | "status" | "allDay" | "startAt" | "endAt" | "startDate" | "endDate">,
  nowSec: number,
  zone: ScheduleZone,
): string {
  const state = getTicketState(event, nowSec, zone);
  if (state === "cancelled") return "已取消";
  if (state === "ended") return "已结束";

  if (state === "live") {
    if (event.startAt != null && nowSec < event.startAt) {
      const mins = Math.max(1, Math.ceil((event.startAt - nowSec) / 60));
      return `还有 ${mins} 分钟`;
    }
    return event.kind === "live" ? "直播时段中" : "进行中";
  }

  // state === "upcoming"
  if (event.allDay) {
    const keys = eventDateKeys(event, zone);
    const todayKey = allDayTodayKey(event, nowSec, zone);
    if (keys.length > 0) {
      const firstKey = keys[0]!;
      const lastKey = keys[keys.length - 1]!;
      if (firstKey <= todayKey && todayKey <= lastKey) return "今日全天";
      const days = diffDateKeys(todayKey, firstKey);
      if (days === 1) return "明天";
      if (days > 1) return `${days} 天后`;
    }
    return "全天";
  }

  if (event.startAt != null) {
    const diffSec = Math.max(1, event.startAt - nowSec);
    const diffMin = Math.ceil(diffSec / 60);
    if (diffMin < 60) return `${diffMin} 分钟后`;
    const diffHours = Math.floor(diffSec / 3600);
    if (diffHours < 24) return `${diffHours} 小时后`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays} 天后`;
  }
  return "待开始";
}

/** Formats the schedule time range for the detail modal and copied summary. */
export function formatEventTimeRange(
  event: Pick<CalendarEventItem, "allDay" | "startAt" | "endAt" | "startDate" | "endDate">,
  zone: ScheduleZone,
): string {
  if (event.allDay) {
    const keys = eventDateKeys(event, zone);
    if (!keys.length) return "全天";
    if (keys.length === 1) return `${formatFullDateWithWeekday(keys[0]!)} 全天`;
    return `${formatFullDateWithWeekday(keys[0]!)} – ${formatShortDate(keys[keys.length - 1]!)} 全天`;
  }
  if (event.startAt == null) return "时间待定";
  const startKey = toScheduleDateKey(event.startAt, zone);
  const startTime = formatScheduleTime(event.startAt, zone);
  if (event.endAt == null || event.endAt <= event.startAt) {
    return `${formatFullDateWithWeekday(startKey)} ${startTime}`;
  }
  const endLastKey = toScheduleDateKey(event.endAt - 1, zone);
  const endClock = formatScheduleTime(event.endAt, zone);
  if (endLastKey === startKey) {
    const shownEnd = endClock === "00:00" ? "24:00" : endClock;
    return `${formatFullDateWithWeekday(startKey)} ${startTime} – ${shownEnd}`;
  }
  const endActualKey = toScheduleDateKey(event.endAt, zone);
  return `${formatFullDateWithWeekday(startKey)} ${startTime} – ${formatShortDate(endActualKey)} ${endClock}`;
}

export function eventTimeZoneLabel(
  { allDay, startAt, endAt }: Pick<CalendarEventItem, "allDay" | "startAt" | "endAt">,
  zone: ScheduleZone,
): string {
  if (allDay || startAt == null) return "";
  if (zone === "beijing") return "北京时间";
  const endMatches = endAt == null || endAt <= startAt || hasBeijingOffset(endAt);
  return hasBeijingOffset(startAt) && endMatches ? "北京时间" : "本地时间";
}

/** Resolves a single member's accent color from MEMBER_COLORS (returns null for asoul or unknown). */
export function memberColorForId(
  memberId: string,
  members: Readonly<Record<string, CalendarMember>> = DEFAULT_CALENDAR_MEMBERS,
): string | null {
  const m = members[memberId] ?? DEFAULT_CALENDAR_MEMBERS[memberId];
  if (!m) return null;
  if (m.characterId && MEMBER_COLORS[m.characterId]) return MEMBER_COLORS[m.characterId]!;
  if (MEMBER_COLORS[m.name]) return MEMBER_COLORS[m.name]!;
  return null;
}

/** Resolves display name for a calendar member id. */
export function memberNameForId(
  memberId: string,
  members: Readonly<Record<string, CalendarMember>> = DEFAULT_CALENDAR_MEMBERS,
): string {
  return members[memberId]?.name ?? DEFAULT_CALENDAR_MEMBERS[memberId]?.name ?? memberId;
}

/**
 * The members an event shows: "asoul" is the A-SOUL account it airs on, so with members named beside it the event
 * shows those members; "asoul" alone stands for the group.
 */
export function shownMemberIds(memberIds: readonly string[]): readonly string[] {
  if (!memberIds.includes("asoul")) return memberIds;
  const named = memberIds.filter((id) => id !== "asoul");
  return named.length ? named : memberIds;
}

/** A group stream (团播): the A-SOUL account with no member named beside it, or five or more members shown. */
export function isGroupStream(memberIds: readonly string[]): boolean {
  const shown = shownMemberIds(memberIds);
  return shown.includes("asoul") || shown.length >= 5;
}

/**
 * Resolves the left 4px stripe CSS background for a ticket card, from the members it shows (`shownMemberIds`):
 * - Ended / cancelled -> var(--c-200)
 * - Group stream (`isGroupStream`) -> the three-member group ribbon (GROUP_BAR_BG)
 * - 2..4 members -> equal-split vertical member colors
 * - 1 member -> single solid member color
 * - No matched member color -> var(--c-400)
 */
export function resolveMemberStripe(
  memberIds: readonly string[],
  muted: boolean,
  members: Readonly<Record<string, CalendarMember>> = DEFAULT_CALENDAR_MEMBERS,
): string {
  if (muted) return "var(--c-200)";
  if (isGroupStream(memberIds)) return GROUP_BAR_BG;
  const colors: string[] = [];
  for (const id of shownMemberIds(memberIds)) {
    const color = memberColorForId(id, members);
    if (color && !colors.includes(color)) colors.push(color);
  }
  if (colors.length === 0) return "var(--c-400)";
  return buildVerticalStripe(colors);
}

/** Stable chronological comparator for events within a day or agenda. */
export function compareEvents(a: CalendarEventItem, b: CalendarEventItem, zone: ScheduleZone): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  if (a.allDay && b.allDay) {
    const ka = eventDateKeys(a, zone)[0] ?? "";
    const kb = eventDateKeys(b, zone)[0] ?? "";
    if (ka !== kb) return ka < kb ? -1 : 1;
  } else {
    const sa = a.startAt ?? Number.MAX_SAFE_INTEGER;
    const sb = b.startAt ?? Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
  }
  const ca = a.status === "cancelled" ? 1 : 0;
  const cb = b.status === "cancelled" ? 1 : 0;
  if (ca !== cb) return ca - cb;
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Tests whether an event matches the active schedule filters. */
export function matchesScheduleFilter(
  event: CalendarEventItem,
  filter: ScheduleFilter,
  isFollowed: (event: CalendarEventItem) => boolean,
): boolean {
  if (filter.category !== "all" && event.kind !== filter.category) return false;
  if (filter.memberIds.length > 0) {
    if (!event.memberIds.some((id) => filter.memberIds.includes(id))) return false;
  }
  if (filter.onlyFollowed && !isFollowed(event)) return false;
  return true;
}

/** Filters events by category, multi-select members (including "asoul"), and onlyFollowed. */
export function filterScheduleEvents(
  events: readonly CalendarEventItem[],
  filter: ScheduleFilter,
  isFollowed: (event: CalendarEventItem) => boolean,
): CalendarEventItem[] {
  return events.filter((ev) => matchesScheduleFilter(ev, filter, isFollowed));
}

/** Indexes events by their schedule date keys, sorted chronologically per day. */
function indexEventsByDate(events: readonly CalendarEventItem[], zone: ScheduleZone): Map<string, CalendarEventItem[]> {
  const map = new Map<string, CalendarEventItem[]>();
  for (const ev of events) {
    for (const key of eventDateKeys(ev, zone)) {
      const bucket = map.get(key);
      if (bucket) bucket.push(ev);
      else map.set(key, [ev]);
    }
  }
  for (const list of map.values()) list.sort((a, b) => compareEvents(a, b, zone));
  return map;
}

function buildCalendarDayCell(
  date: string,
  refYear: number,
  refMonth: number,
  weekday: number,
  byDate: Map<string, CalendarEventItem[]>,
  opts: CalendarViewOptions,
): CalendarDayCell {
  const parsed = parseDateKey(date)!;
  const dayEvents = byDate.get(date) ?? [];
  const active = dayEvents.filter((ev) => ev.status !== "cancelled");

  const lit = active.some((ev) => opts.isLit(ev) && getTicketState(ev, opts.nowSec, opts.zone) !== "ended");
  const hasLive = active.some((ev) => getTicketState(ev, opts.nowSec, opts.zone) === "live");
  const on = [...new Set(active.flatMap((ev) => (isGroupStream(ev.memberIds) ? ["asoul"] : shownMemberIds(ev.memberIds))))];

  return {
    date,
    year: parsed.year,
    month: parsed.month,
    day: parsed.day,
    weekday,
    weekdayShort: WEEKDAY_SHORT[weekday]!,
    inMonth: parsed.year === refYear && parsed.month === refMonth,
    isToday: date === opts.todayKey,
    isSelected: date === opts.selectedDate,
    isWeekend: weekday >= 5,
    count: active.length,
    festival: active.map(festivalOf).find(Boolean)?.replace(/^.+(?=周年)/, "").slice(0, 2) ?? null,
    who: [...FACE_ORDER.filter((id) => on.includes(id)), ...on.filter((id) => !(FACE_ORDER as readonly string[]).includes(id))],
    lit,
    hasLive,
  };
}

/**
 * Generates a fixed 42-cell month grid (6 weeks, Monday through Sunday),
 * padded with trailing days of the previous month and leading days of the next month.
 */
export function buildMonthGrid(
  year: number,
  month: number,
  events: readonly CalendarEventItem[],
  opts: CalendarViewOptions,
): CalendarDayCell[] {
  const byDate = indexEventsByDate(events, opts.zone);
  const firstKey = formatDateKey(year, month, 1);
  const lead = weekdayOfDateKey(firstKey);
  const startKey = shiftDateKey(firstKey, -lead);

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i++) {
    const date = shiftDateKey(startKey, i);
    cells.push(buildCalendarDayCell(date, year, month, i % 7, byDate, opts));
  }
  return cells;
}

/** Generates the 7-cell week strip (Monday through Sunday) containing `anchorDate`. */
export function buildWeekStrip(
  anchorDate: string,
  events: readonly CalendarEventItem[],
  opts: CalendarViewOptions,
): CalendarDayCell[] {
  const byDate = indexEventsByDate(events, opts.zone);
  const parsed = parseDateKey(anchorDate) ?? parseDateKey(opts.todayKey)!;
  const normalizedAnchor = formatDateKey(parsed.year, parsed.month, parsed.day);
  const weekStart = shiftDateKey(normalizedAnchor, -weekdayOfDateKey(normalizedAnchor));

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 7; i++) {
    const date = shiftDateKey(weekStart, i);
    cells.push(buildCalendarDayCell(date, parsed.year, parsed.month, i, byDate, opts));
  }
  return cells;
}

/**
 * The day's list, what is still ahead first: the day's broadcast on now and those to come, the nearest of the days
 * after, and at the foot the day's broadcasts that are over.
 */
export function dayRows(agenda: DayAgendaResult, nowSec: number, zone: ScheduleZone): DayRow[] {
  const ticket = (event: CalendarEventItem, after = false): DayRow => ({ key: event.id, event, after });
  const state = (ev: CalendarEventItem) => getTicketState(ev, nowSec, zone);
  const on = (ev: CalendarEventItem) => state(ev) === "live" && !isPreLive(ev, nowSec, zone);
  const ahead = agenda.dayEvents.filter((ev) => state(ev) !== "ended");
  const over = agenda.dayEvents.filter((ev) => state(ev) === "ended");
  const later = agenda.upcomingAfter;
  const rows = [...ahead.filter(on), ...ahead.filter((ev) => !on(ev))].map((ev) => ticket(ev));
  if (later.length) rows.push({ key: "after", head: "之后", count: later.length }, ...later.map((item) => ticket(item.event, true)));
  // With nothing above them they are the whole list, which the page's heading names.
  if (rows.length && over.length) rows.push({ key: "over", head: "已播完", count: over.length });
  return [...rows, ...over.map((ev) => ticket(ev))];
}

/**
 * Builds the single-day agenda:
 * - `dayEvents`: filtered events occurring on `selectedDate`
 * - `upcomingAfter`: nearest up to 3 unstarted, non-cancelled filtered events strictly after `selectedDate`
 */
export function buildDayAgenda(
  filteredEvents: readonly CalendarEventItem[],
  selectedDate: string,
  nowSec: number,
  zone: ScheduleZone,
  limit = 3,
): DayAgendaResult {
  const dayEvents: CalendarEventItem[] = [];
  const dayEventIds = new Set<string>();
  const upcomingCandidates: UpcomingScheduleItem[] = [];

  for (const ev of filteredEvents) {
    const keys = eventDateKeys(ev, zone);
    if (keys.includes(selectedDate)) {
      dayEvents.push(ev);
      dayEventIds.add(ev.id);
    }
  }
  dayEvents.sort((a, b) => compareEvents(a, b, zone));

  for (const ev of filteredEvents) {
    if (ev.status === "cancelled" || dayEventIds.has(ev.id)) continue;
    const keys = eventDateKeys(ev, zone);
    const firstKey = keys[0];
    if (!firstKey || firstKey <= selectedDate) continue;

    if (ev.allDay) {
      const lastKey = keys[keys.length - 1]!;
      if (lastKey < allDayTodayKey(ev, nowSec, zone)) continue;
    } else {
      if (ev.startAt == null || ev.startAt <= nowSec) continue;
    }
    upcomingCandidates.push({ date: firstKey, event: ev });
  }

  upcomingCandidates.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return compareEvents(a.event, b.event, zone);
  });

  return {
    date: selectedDate,
    dayEvents,
    upcomingAfter: upcomingCandidates.slice(0, limit),
  };
}

/** Groups filtered events by day across the Monday–Sunday week containing `selectedDate`. */
export function buildWeekAgenda(
  filteredEvents: readonly CalendarEventItem[],
  selectedDate: string,
  todayKey: string,
  zone: ScheduleZone,
): WeekAgendaDay[] {
  const byDate = indexEventsByDate(filteredEvents, zone);
  const parsed = parseDateKey(selectedDate) ?? parseDateKey(todayKey)!;
  const normalized = formatDateKey(parsed.year, parsed.month, parsed.day);
  const weekStart = shiftDateKey(normalized, -weekdayOfDateKey(normalized));

  const days: WeekAgendaDay[] = [];
  for (let i = 0; i < 7; i++) {
    const date = shiftDateKey(weekStart, i);
    days.push({
      date,
      weekday: i,
      weekdayName: WEEKDAY_NAMES[i]!,
      shortDate: formatShortDate(date),
      isToday: date === todayKey,
      isSelected: date === normalized,
      isWeekend: i >= 5,
      events: byDate.get(date) ?? [],
    });
  }
  return days;
}

/** Builds a clean plain-text schedule summary for clipboard copy. */
export function formatEventSummary(
  event: CalendarEventItem,
  zone: ScheduleZone,
  members: Readonly<Record<string, CalendarMember>> = DEFAULT_CALENDAR_MEMBERS,
): string {
  const tag = event.label?.trim() || (event.kind === "live" ? "直播" : "日程");
  const lines: string[] = [`【${tag}】${liveTitle(event.title, event.label)}`];
  const zoneLabel = eventTimeZoneLabel(event, zone);
  lines.push(`时间：${formatEventTimeRange(event, zone)}${zoneLabel ? `（${zoneLabel}）` : ""}`);
  if (event.memberIds.length > 0) {
    lines.push(`成员：${event.memberIds.map((id) => memberNameForId(id, members)).join("、")}`);
  }
  if (event.location.trim()) {
    lines.push(`地点：${event.location.trim()}`);
  }
  const link = primaryLiveUrl(event, members)
    ?? (event.links.original && isAllowedLiveUrl(event.links.original) ? event.links.original : null);
  if (link) {
    lines.push(`链接：${link}`);
  }
  return lines.join("\n");
}
