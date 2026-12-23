import { afterEach, describe, expect, it, vi } from "vitest";
import type { CalendarEventItem } from "../../calendar/types";
import { hasBeijingOffset, scheduleZoneOffset } from "../../calendar/time";
import { MEMBER_COLORS } from "../../characterMeta";
import {
  GROUP_BAR_BG,
  GROUP_COLORS,
  GROUP_DOT_BG,
  buildDayAgenda,
  buildMonthGrid,
  buildWeekAgenda,
  buildWeekStrip,
  calendarRequestWindow,
  dayRows,
  eventDateKeys,
  filterScheduleEvents,
  formatScheduleTime,
  formatEventSummary,
  formatEventTimeRange,
  formatTicketStatus,
  getTicketState,
  isGroupStream,
  isPreLive,
  resolveMemberStripe,
  shownMemberIds,
  toScheduleDateKey,
  type ScheduleFilter,
} from "./scheduleView";

/** Builds a Unix timestamp in seconds for a Beijing Time (UTC+8) wall clock. */
function bjSec(y: number, m: number, d: number, hh = 0, mm = 0, ss = 0): number {
  return Math.floor(Date.UTC(y, m - 1, d, hh - 8, mm, ss) / 1000);
}

function makeEvent(overrides: Partial<CalendarEventItem> = {}): CalendarEventItem {
  return {
    id: "ev-1",
    revision: 1,
    title: "嘉然晚间直播",
    description: "",
    location: "",
    categories: [],
    label: "直播",
    kind: "live",
    status: "confirmed",
    memberIds: ["diana"],
    pinned: false,
    allDay: false,
    startAt: bjSec(2026, 11, 20, 20, 0),
    endAt: bjSec(2026, 11, 20, 22, 0),
    startDate: null,
    endDate: null,
    links: { live: null, original: null, replay: null },
    ...overrides,
  };
}

describe("Beijing time & eventDateKeys", () => {
  it("converts timestamps using UTC+8 regardless of local timezone", () => {
    // 2026-11-20 16:00:00 UTC is 2026-11-21 00:00:00 Beijing Time.
    const utcMidnightBj = Date.UTC(2026, 10, 20, 16, 0, 0) / 1000;
    expect(toScheduleDateKey(utcMidnightBj, "beijing")).toBe("2026-11-21");
    expect(formatScheduleTime(utcMidnightBj, "beijing")).toBe("00:00");
    expect(toScheduleDateKey(utcMidnightBj - 1, "beijing")).toBe("2026-11-20");
    expect(formatScheduleTime(utcMidnightBj - 1, "beijing")).toBe("23:59");
  });

  it("keeps a timed event ending exactly at Beijing 00:00:00 on its starting day only", () => {
    const ev = makeEvent({
      startAt: bjSec(2026, 11, 20, 20, 0),
      endAt: bjSec(2026, 11, 21, 0, 0),
    });
    expect(eventDateKeys(ev, "beijing")).toEqual(["2026-11-20"]);
    expect(formatEventTimeRange(ev, "beijing")).toBe("2026年11月20日（周五） 20:00 – 24:00");
  });

  it("assigns a timed event crossing past Beijing 00:00:00 to both days", () => {
    const ev = makeEvent({
      startAt: bjSec(2026, 11, 20, 23, 0),
      endAt: bjSec(2026, 11, 21, 1, 0),
    });
    expect(eventDateKeys(ev, "beijing")).toEqual(["2026-11-20", "2026-11-21"]);
  });

  it("handles single-day and multi-day all-day events with exclusive endDate", () => {
    const single = makeEvent({
      allDay: true,
      startAt: null,
      endAt: null,
      startDate: "2026-11-20",
      endDate: "2026-11-21",
    });
    expect(eventDateKeys(single, "beijing")).toEqual(["2026-11-20"]);

    const multi = makeEvent({
      allDay: true,
      startAt: null,
      endAt: null,
      startDate: "2026-11-20",
      endDate: "2026-11-23",
    });
    expect(eventDateKeys(multi, "beijing")).toEqual(["2026-11-20", "2026-11-21", "2026-11-22"]);

    const noEnd = makeEvent({
      allDay: true,
      startAt: null,
      endAt: null,
      startDate: "2026-11-20",
      endDate: null,
    });
    expect(eventDateKeys(noEnd, "beijing")).toEqual(["2026-11-20"]);
  });
});

describe("local schedule time", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses the UTC-5 system date for today, the week, and timed event grouping", () => {
    vi.stubEnv("TZ", "America/New_York");
    const startAt = Date.UTC(2026, 10, 22, 23, 30) / 1000;
    const event = makeEvent({ startAt, endAt: startAt + 70 * 60 });
    const events = [event];
    const localToday = toScheduleDateKey(startAt, "local");
    const beijingToday = toScheduleDateKey(startAt, "beijing");

    expect(hasBeijingOffset(startAt)).toBe(false);
    expect(localToday).toBe("2026-11-22");
    expect(beijingToday).toBe("2026-11-23");
    expect(eventDateKeys(event, "local")).toEqual([localToday]);
    expect(eventDateKeys(event, "beijing")).toEqual([beijingToday]);
    expect(formatScheduleTime(startAt, "local")).toBe("18:30");
    expect(formatEventTimeRange(event, "local")).toBe("2026年11月22日（周日） 18:30 – 19:40");
    expect(formatEventSummary(event, "local")).toContain("18:30 – 19:40（本地时间）");
    expect(formatEventTimeRange(event, "beijing")).toBe("2026年11月23日（周一） 07:30 – 08:40");

    for (const [zone, todayKey, otherDate, weekStart] of [
      ["local", localToday, beijingToday, "2026-11-16"],
      ["beijing", beijingToday, localToday, "2026-11-23"],
    ] as const) {
      const opts = { zone, todayKey, selectedDate: todayKey, nowSec: startAt, isLit: () => false };
      const month = buildMonthGrid(2026, 11, events, opts);
      expect(month.find((cell) => cell.date === todayKey)).toMatchObject({ isToday: true, count: 1 });
      expect(month.find((cell) => cell.date === otherDate)).toMatchObject({ isToday: false, count: 0 });
      const strip = buildWeekStrip(todayKey, events, opts);
      expect(strip[0]?.date).toBe(weekStart);
      expect(strip.find((cell) => cell.isToday)).toMatchObject({ date: todayKey, count: 1 });
      expect(buildDayAgenda(events, todayKey, startAt, zone).dayEvents).toEqual(events);
      const week = buildWeekAgenda(events, todayKey, todayKey, zone);
      expect(week[0]?.date).toBe(weekStart);
      expect(week.find((day) => day.isToday)).toMatchObject({ date: todayKey, events });
    }
    expect(calendarRequestWindow(localToday, localToday, "local")).toEqual({
      from: "2026-11-22", until: "2026-11-24",
    });
  });

  it("keeps date-only events identical even when the current local and Beijing dates differ", () => {
    vi.stubEnv("TZ", "America/New_York");
    const nowSec = Date.UTC(2026, 10, 22, 23, 30) / 1000;
    const event = makeEvent({
      allDay: true, startAt: null, endAt: null, startDate: "2026-11-23", endDate: "2026-11-25",
    });
    for (const zone of ["local", "beijing"] as const) {
      expect(eventDateKeys(event, zone)).toEqual(["2026-11-23", "2026-11-24"]);
      expect(formatEventTimeRange(event, zone)).toBe("2026年11月23日（周一） – 11月24日 全天");
      expect(formatTicketStatus(event, nowSec, zone)).toBe("今日全天");
    }
    expect(formatEventSummary(event, "local")).toBe(formatEventSummary(event, "beijing"));
  });

  it("keeps an event ending at local midnight on the previous date", () => {
    vi.stubEnv("TZ", "America/New_York");
    const endAt = Date.UTC(2026, 10, 23, 5) / 1000;
    const event = makeEvent({ startAt: endAt - 70 * 60, endAt });
    expect(eventDateKeys(event, "local")).toEqual(["2026-11-22"]);
    expect(formatEventTimeRange(event, "local")).toBe("2026年11月22日（周日） 22:50 – 24:00");
    expect(eventDateKeys({ ...event, endAt: endAt + 1 }, "local")).toEqual(["2026-11-22", "2026-11-23"]);
  });

  it("matches Beijing output word for word when the system uses UTC+8", () => {
    vi.stubEnv("TZ", "Asia/Shanghai");
    const startAt = bjSec(2026, 11, 22, 22, 50);
    const event = makeEvent({ startAt, endAt: startAt + 70 * 60 });
    expect(hasBeijingOffset(startAt)).toBe(true);
    expect(toScheduleDateKey(startAt, "local")).toBe(toScheduleDateKey(startAt, "beijing"));
    expect(formatScheduleTime(startAt, "local")).toBe(formatScheduleTime(startAt, "beijing"));
    expect(eventDateKeys(event, "local")).toEqual(eventDateKeys(event, "beijing"));
    expect(formatEventTimeRange(event, "local")).toBe(formatEventTimeRange(event, "beijing"));
    expect(formatEventSummary(event, "local")).toBe(formatEventSummary(event, "beijing"));
    expect(calendarRequestWindow("2026-11-22", "2026-11-22", "local")).toEqual(
      calendarRequestWindow("2026-11-22", "2026-11-22", "beijing"),
    );
  });

  it("uses the system daylight-saving offset at each endpoint", () => {
    vi.stubEnv("TZ", "America/New_York");
    const startAt = Date.UTC(2026, 2, 8, 6, 30) / 1000;
    const event = makeEvent({ startAt, endAt: startAt + 70 * 60 });
    expect(formatEventTimeRange(event, "local")).toBe("2026年3月8日（周日） 01:30 – 03:40");
    expect(getTicketState(event, startAt + 65 * 60, "local")).toBe("live");
    expect(getTicketState(event, startAt + 70 * 60, "local")).toBe("ended");
  });

  it("gives the check-in the offset of the calendar's zone, whose dates it then counts the same", () => {
    const dateAt = (unixSec: number, offset: number) => new Date((unixSec + offset * 60) * 1000).toISOString().slice(0, 10);
    const winter = Date.UTC(2026, 11, 9, 3, 30) / 1000;
    const summer = Date.UTC(2026, 6, 9, 3, 30) / 1000;
    vi.stubEnv("TZ", "America/New_York");
    expect([scheduleZoneOffset("local", winter), scheduleZoneOffset("local", summer)]).toEqual([-300, -240]);
    expect(scheduleZoneOffset("beijing", winter)).toBe(480);
    for (const at of [winter, summer]) {
      for (const zone of ["local", "beijing"] as const) {
        expect(dateAt(at, scheduleZoneOffset(zone, at))).toBe(toScheduleDateKey(at, zone));
      }
    }
    expect(dateAt(winter, scheduleZoneOffset("local", winter))).toBe("2026-12-08");
    vi.stubEnv("TZ", "UTC");
    expect(Object.is(scheduleZoneOffset("local", winter), 0)).toBe(true);
    vi.stubEnv("TZ", "Asia/Kolkata");
    expect(scheduleZoneOffset("local", winter)).toBe(330);
  });

  it("includes the preceding Beijing date for a system offset east of UTC+8", () => {
    vi.stubEnv("TZ", "Pacific/Auckland");
    expect(calendarRequestWindow("2026-11-22", "2026-11-22", "local")).toEqual({
      from: "2026-11-21", until: "2026-11-23",
    });
  });
});

describe("getTicketState & formatTicketStatus", () => {
  const start = bjSec(2026, 11, 20, 20, 0);
  const end = bjSec(2026, 11, 20, 22, 0);
  const ev = makeEvent({ startAt: start, endAt: end });

  it("returns upcoming before the 15-minute pre-live window", () => {
    expect(getTicketState(ev, start - 901, "beijing")).toBe("upcoming");
    expect(isPreLive(ev, start - 901, "beijing")).toBe(false);
    expect(formatTicketStatus(ev, start - 7200, "beijing")).toBe("2 小时后");
    expect(formatTicketStatus(ev, start - 1800, "beijing")).toBe("30 分钟后");
  });

  it("returns live during the 15-minute lead window and live slot, and ended at exact endAt", () => {
    expect(getTicketState(ev, start - 900, "beijing")).toBe("live");
    expect(isPreLive(ev, start - 900, "beijing")).toBe(true);
    expect(formatTicketStatus(ev, start - 720, "beijing")).toBe("还有 12 分钟");

    expect(getTicketState(ev, start, "beijing")).toBe("live");
    expect(isPreLive(ev, start, "beijing")).toBe(false);
    expect(formatTicketStatus(ev, start + 600, "beijing")).toBe("直播时段中");

    expect(getTicketState(ev, end - 1, "beijing")).toBe("live");
    expect(getTicketState(ev, end, "beijing")).toBe("ended");
    expect(formatTicketStatus(ev, end, "beijing")).toBe("已结束");
  });

  it("always returns cancelled when status is cancelled", () => {
    const cancelled = makeEvent({ startAt: start, endAt: end, status: "cancelled" });
    expect(getTicketState(cancelled, start + 300, "beijing")).toBe("cancelled");
    expect(formatTicketStatus(cancelled, start + 300, "beijing")).toBe("已取消");
  });

  it("uses the supplied 70-minute duration for live status and end time", () => {
    const short = makeEvent({ startAt: start, endAt: start + 70 * 60 });
    expect(getTicketState(short, start + 65 * 60, "beijing")).toBe("live");
    expect(formatTicketStatus(short, start + 65 * 60, "beijing")).toBe("直播时段中");
    expect(getTicketState(short, start + 70 * 60, "beijing")).toBe("ended");
    expect(formatTicketStatus(short, start + 70 * 60, "beijing")).toBe("已结束");
    expect(formatEventTimeRange(short, "beijing")).toBe("2026年11月20日（周五） 20:00 – 21:10");
  });

  it("classifies all-day events as upcoming on today/future and ended on past, never live", () => {
    const allDay = makeEvent({
      allDay: true,
      kind: "other",
      startAt: null,
      endAt: null,
      startDate: "2026-11-20",
      endDate: "2026-11-21",
    });
    expect(getTicketState(allDay, bjSec(2026, 11, 19, 12, 0), "beijing")).toBe("upcoming");
    expect(formatTicketStatus(allDay, bjSec(2026, 11, 19, 12, 0), "beijing")).toBe("明天");

    expect(getTicketState(allDay, bjSec(2026, 11, 20, 12, 0), "beijing")).toBe("upcoming");
    expect(formatTicketStatus(allDay, bjSec(2026, 11, 20, 12, 0), "beijing")).toBe("今日全天");

    expect(getTicketState(allDay, bjSec(2026, 11, 21, 0, 0), "beijing")).toBe("ended");
    expect(formatTicketStatus(allDay, bjSec(2026, 11, 21, 0, 0), "beijing")).toBe("已结束");
  });
});

describe("buildMonthGrid & buildWeekStrip", () => {
  it("builds a 42-cell Monday-Sunday grid with prev/next month padding and who each day is about", () => {
    const nowSec = bjSec(2026, 11, 20, 18, 0);
    const events: CalendarEventItem[] = [
      // Three broadcasts to come on 2026-11-20, only 嘉然's followed -> her face
      makeEvent({ id: "e1", memberIds: ["diana"], startAt: bjSec(2026, 11, 20, 19, 0), endAt: bjSec(2026, 11, 20, 20, 0) }),
      makeEvent({ id: "e2", memberIds: ["eileen", "bella"], startAt: bjSec(2026, 11, 20, 20, 0), endAt: bjSec(2026, 11, 20, 21, 0) }),
      makeEvent({ id: "e3", memberIds: ["fiona"], startAt: bjSec(2026, 11, 20, 21, 0), endAt: bjSec(2026, 11, 20, 22, 0) }),
      // Cancelled event on 2026-11-21 -> excluded from count and face
      makeEvent({ id: "e4", memberIds: ["gladys"], status: "cancelled", startAt: bjSec(2026, 11, 21, 20, 0), endAt: bjSec(2026, 11, 21, 22, 0) }),
      // Ended followed event on 2026-11-19 -> over and by one member: nothing under its number
      makeEvent({ id: "e5", memberIds: ["diana"], startAt: bjSec(2026, 11, 19, 20, 0), endAt: bjSec(2026, 11, 19, 22, 0) }),
      // Group stream in December padding cell
      makeEvent({ id: "e6", memberIds: ["asoul"], startAt: bjSec(2026, 12, 1, 20, 0), endAt: bjSec(2026, 12, 1, 22, 0) }),
    ];

    // November 2026 starts on Sunday -> 6 trailing October days + 30 November days + 6 December days = 42
    const grid = buildMonthGrid(2026, 11, events, {
      zone: "beijing",
      todayKey: "2026-11-20",
      selectedDate: "2026-11-20",
      nowSec,
      isLit: (ev) => ev.memberIds.includes("diana") || ev.memberIds.includes("gladys"),
    });

    expect(grid).toHaveLength(42);
    expect(grid[0]).toMatchObject({ date: "2026-10-26", weekday: 0, inMonth: false });
    expect(grid[6]).toMatchObject({ date: "2026-11-01", weekday: 6, inMonth: true, isWeekend: true });
    expect(grid[41]).toMatchObject({ date: "2026-12-06", weekday: 6, inMonth: false });

    const nov20 = grid.find((c) => c.date === "2026-11-20")!;
    expect(nov20.isToday).toBe(true);
    expect(nov20.isSelected).toBe(true);
    expect(nov20.count).toBe(3);
    expect(nov20).toMatchObject({ festival: null, lit: true, who: ["diana", "eileen", "bella", "fiona"] });

    const nov21 = grid.find((c) => c.date === "2026-11-21")!;
    expect(nov21.count).toBe(0);
    expect(nov21).toMatchObject({ festival: null, who: [] });

    const nov19 = grid.find((c) => c.date === "2026-11-19")!;
    expect(nov19.count).toBe(1);
    expect(nov19).toMatchObject({ festival: null, lit: false });

    const dec01 = grid.find((c) => c.date === "2026-12-01")!;
    expect(dec01.inMonth).toBe(false);
    expect(dec01).toMatchObject({ festival: null, lit: false, who: ["asoul"] });
  });

  it("builds a 7-cell Monday-Sunday week strip around anchorDate", () => {
    const nowSec = bjSec(2026, 11, 22, 12, 0);
    // 2026-11-22 is Sunday -> week is 2026-11-16 (Mon) .. 2026-11-22 (Sun)
    const strip = buildWeekStrip("2026-11-22", [], {
      zone: "beijing",
      todayKey: "2026-11-20",
      selectedDate: "2026-11-22",
      nowSec,
      isLit: () => false,
    });
    expect(strip).toHaveLength(7);
    expect(strip[0]!.date).toBe("2026-11-16");
    expect(strip[6]!.date).toBe("2026-11-22");
    expect(strip[6]!.isSelected).toBe(true);
    expect(strip[4]!.isToday).toBe(true);
  });
});

describe("filterScheduleEvents, buildDayAgenda & buildWeekAgenda", () => {
  const events: CalendarEventItem[] = [
    makeEvent({ id: "d1", kind: "live", memberIds: ["diana"], startAt: bjSec(2026, 11, 20, 20, 0), endAt: bjSec(2026, 11, 20, 22, 0) }),
    makeEvent({ id: "g1", kind: "live", memberIds: ["asoul"], startAt: bjSec(2026, 11, 21, 20, 0), endAt: bjSec(2026, 11, 21, 22, 0) }),
    makeEvent({ id: "o1", kind: "other", memberIds: ["bella"], startAt: bjSec(2026, 11, 22, 12, 0), endAt: bjSec(2026, 11, 22, 14, 0) }),
    makeEvent({ id: "c1", kind: "live", status: "cancelled", memberIds: ["eileen"], startAt: bjSec(2026, 11, 23, 20, 0), endAt: bjSec(2026, 11, 23, 22, 0) }),
    makeEvent({ id: "f1", kind: "live", memberIds: ["fiona"], startAt: bjSec(2026, 11, 24, 20, 0), endAt: bjSec(2026, 11, 24, 22, 0) }),
    makeEvent({ id: "s1", kind: "live", memberIds: ["gladys"], startAt: bjSec(2026, 11, 25, 20, 0), endAt: bjSec(2026, 11, 25, 22, 0) }),
  ];

  it("filters by category, multi-select memberIds (including asoul), and onlyFollowed", () => {
    const f1: ScheduleFilter = { category: "live", memberIds: ["diana", "asoul"], onlyFollowed: false };
    expect(filterScheduleEvents(events, f1, () => false).map((e) => e.id)).toEqual(["d1", "g1"]);

    const f2: ScheduleFilter = { category: "other", memberIds: [], onlyFollowed: false };
    expect(filterScheduleEvents(events, f2, () => false).map((e) => e.id)).toEqual(["o1"]);

    const f3: ScheduleFilter = { category: "all", memberIds: [], onlyFollowed: true };
    expect(filterScheduleEvents(events, f3, (ev) => ev.id === "o1" || ev.id === "g1").map((e) => e.id)).toEqual(["g1", "o1"]);
  });

  it("returns dayEvents and up to 3 nearest unstarted non-cancelled upcoming events after selectedDate", () => {
    const nowSec = bjSec(2026, 11, 20, 15, 0);
    const agenda = buildDayAgenda(events, "2026-11-20", nowSec, "beijing");
    expect(agenda.dayEvents.map((e) => e.id)).toEqual(["d1"]);
    // Skips cancelled c1 on Nov 23, takes g1 (Nov 21), o1 (Nov 22), f1 (Nov 24), caps at 3 (drops s1)
    expect(agenda.upcomingAfter.map((item) => [item.date, item.event.id])).toEqual([
      ["2026-11-21", "g1"],
      ["2026-11-22", "o1"],
      ["2026-11-24", "f1"],
    ]);
  });

  it("lists what is still ahead first and the day's broadcasts that are over at the foot", () => {
    const at = (hh: number) => bjSec(2026, 11, 20, hh);
    const day = [
      makeEvent({ id: "done", startAt: at(9), endAt: at(10) }),
      makeEvent({ id: "on", startAt: at(14), endAt: at(16) }),
      makeEvent({ id: "next", startAt: at(20), endAt: at(22) }),
    ];
    const keys = (date: string, nowSec: number, list = [...events.slice(1), ...day]) =>
      dayRows(buildDayAgenda(list, date, nowSec, "beijing"), nowSec, "beijing").map((row) => row.key);
    expect(keys("2026-11-20", at(15))).toEqual(["on", "next", "after", "g1", "o1", "f1", "over", "done"]);
    // A day gone by, looked back at from the next morning.
    expect(keys("2026-11-20", at(34))).toEqual(["after", "g1", "o1", "f1", "over", "done", "on", "next"]);
    // Nothing ahead: the day alone, with no heading.
    expect(keys("2026-11-20", at(34), day)).toEqual(["done", "on", "next"]);
  });

  it("groups week agenda Monday through Sunday for the selected date", () => {
    const week = buildWeekAgenda(events, "2026-11-20", "2026-11-20", "beijing");
    expect(week).toHaveLength(7);
    expect(week.map((d) => d.date)).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
    ]);
    expect(week[4]!.events.map((e) => e.id)).toEqual(["d1"]);
    expect(week[5]!.events.map((e) => e.id)).toEqual(["g1"]);
    expect(week[6]!.events.map((e) => e.id)).toEqual(["o1"]);
  });
});

describe("resolveMemberStripe & formatEventSummary", () => {
  it("resolves single color, multi-member vertical split, 5-member/asoul rainbow, and muted fallback", () => {
    expect(resolveMemberStripe(["diana"], false)).toBe(MEMBER_COLORS["嘉然"]);
    expect(resolveMemberStripe(["diana", "bella"], false)).toBe(
      `linear-gradient(180deg, ${MEMBER_COLORS["嘉然"]} 0.00% 50.00%, ${MEMBER_COLORS["贝拉"]} 50.00% 100.00%)`,
    );
    expect(resolveMemberStripe(["asoul"], false)).toBe(GROUP_BAR_BG);
    // A show on the A-SOUL account with three members named: their colours, not all five.
    expect(resolveMemberStripe(["diana", "eileen", "bella", "asoul"], false)).toBe(
      resolveMemberStripe(["diana", "eileen", "bella"], false),
    );
    expect(shownMemberIds(["diana", "eileen", "bella", "asoul"])).toEqual(["diana", "eileen", "bella"]);
    expect(shownMemberIds(["asoul"])).toEqual(["asoul"]);
    expect(resolveMemberStripe(["diana", "eileen", "bella", "fiona", "gladys"], false)).toBe(GROUP_BAR_BG);
    expect(resolveMemberStripe(["diana"], true)).toBe("var(--c-200)");
  });

  it("draws a group stream in 嘉然, 乃琳 and 贝拉's colours only", () => {
    const three = [MEMBER_COLORS["嘉然"]!, MEMBER_COLORS["乃琳"]!, MEMBER_COLORS["贝拉"]!];
    expect(GROUP_COLORS).toEqual(three);
    expect(GROUP_BAR_BG).toBe(
      `linear-gradient(180deg, ${three[0]} 0.00% 33.33%, ${three[1]} 33.33% 66.67%, ${three[2]} 66.67% 100.00%)`,
    );
    expect(GROUP_DOT_BG).toBe(`conic-gradient(${three[0]} 0deg 120deg, ${three[1]} 120deg 240deg, ${three[2]} 240deg 360deg)`);
    for (const bg of [GROUP_BAR_BG, GROUP_DOT_BG]) {
      expect(bg).not.toContain(MEMBER_COLORS["心宜"]);
      expect(bg).not.toContain(MEMBER_COLORS["思诺"]);
    }

    expect(isGroupStream(["asoul"])).toBe(true);
    expect(isGroupStream(["diana", "eileen", "bella", "fiona", "gladys"])).toBe(true);
    expect(isGroupStream(["fiona", "gladys", "diana", "eileen", "bella", "asoul"])).toBe(true);
    expect(isGroupStream(["diana", "bella", "asoul"])).toBe(false);
    expect(isGroupStream(["diana", "eileen", "fiona", "gladys"])).toBe(false);
    expect(resolveMemberStripe(["fiona", "gladys", "diana", "eileen", "bella"], false)).toBe(GROUP_BAR_BG);

    // Single, duo and smaller multi-member streams keep their own members' colours.
    expect(resolveMemberStripe(["fiona"], false)).toBe(MEMBER_COLORS["心宜"]);
    expect(resolveMemberStripe(["fiona", "gladys"], false)).toBe(
      `linear-gradient(180deg, ${MEMBER_COLORS["心宜"]} 0.00% 50.00%, ${MEMBER_COLORS["思诺"]} 50.00% 100.00%)`,
    );
    expect(resolveMemberStripe(["gladys", "asoul"], false)).toBe(MEMBER_COLORS["思诺"]);
    expect(resolveMemberStripe(["diana", "eileen", "fiona", "gladys"], false)).toContain(MEMBER_COLORS["思诺"]);
  });

  it("has a word for a celebration alone: a programme and a group stream are broadcasts like the others", () => {
    const at = (h: number) => bjSec(2026, 11, 20, h, 0);
    const events = [
      makeEvent({ id: "a", label: "突击", memberIds: ["diana"], startAt: at(9), endAt: at(10) }),
      makeEvent({ id: "b", label: "日常", memberIds: ["eileen"], startAt: at(19), endAt: at(20) }),
    ];
    const day = (list: CalendarEventItem[], opts: { isLit?: (ev: CalendarEventItem) => boolean; nowSec?: number; todayKey?: string } = {}) =>
      buildMonthGrid(2026, 11, list, {
        zone: "beijing", todayKey: "2026-11-20", selectedDate: "2026-11-20", nowSec: at(12), isLit: () => true, ...opts,
      }).find((c) => c.date === "2026-11-20")!;
    const tomorrow = { todayKey: "2026-11-21", nowSec: bjSec(2026, 11, 21, 9, 0) };

    // One of the two is over at noon: the day still has two.
    expect(day(events)).toMatchObject({ festival: null, count: 2, lit: true });
    expect(day(events, { isLit: (ev) => ev.id === "a" })).toMatchObject({ festival: null, count: 2, lit: false });
    expect(day(events, tomorrow)).toMatchObject({ festival: null, count: 2, lit: false });

    const duo = makeEvent({ id: "c", label: "节目", memberIds: ["gladys", "fiona"], startAt: at(18), endAt: at(19) });
    const group = makeEvent({ id: "d", label: "日常", memberIds: ["diana", "eileen", "bella"], startAt: at(20), endAt: at(22) });
    expect(day([...events, duo, group])).toMatchObject({ festival: null, count: 4, lit: true });
    const show = makeEvent({
      id: "e", label: "节目", title: "【节目】六周年纪念直播: 好戏开场", memberIds: ["diana", "eileen", "bella"], startAt: at(20), endAt: at(22),
    });
    expect(day([duo, group, show])).toMatchObject({ festival: "周年", lit: true });
    expect(day([duo, group, show], tomorrow)).toMatchObject({ festival: "周年", lit: false });
    const birthday = makeEvent({ id: "g", label: "生日会", title: "【生日会】贝拉生日会", memberIds: ["bella"], startAt: at(20), endAt: at(22) });
    expect(day([birthday]).festival).toBe("生日");
  });

  it("formats a plain-text summary including Beijing time, members, location, and live link", () => {
    const ev = makeEvent({
      title: "晚间歌回",
      location: "B站直播间",
      memberIds: ["diana"],
      links: { live: "https://live.bilibili.com/22637261", original: null, replay: null },
    });
    const summary = formatEventSummary(ev, "beijing");
    expect(summary).toContain("【直播】晚间歌回");
    expect(summary).toContain("2026年11月20日（周五） 20:00 – 22:00（北京时间）");
    expect(summary).toContain("成员：嘉然");
    expect(summary).toContain("地点：B站直播间");
    expect(summary).toContain("https://live.bilibili.com/22637261");
  });
});
