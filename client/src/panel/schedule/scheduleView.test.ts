import { describe, expect, it } from "vitest";
import type { CalendarEventItem } from "../../calendar/types";
import { MEMBER_COLORS } from "../../characterMeta";
import {
  FIVE_MEMBER_BAR_BG,
  FIVE_MEMBER_DOT_BG,
  buildDayAgenda,
  buildMonthGrid,
  buildWeekAgenda,
  buildWeekStrip,
  eventDateKeys,
  filterScheduleEvents,
  formatBeijingTime,
  formatEventSummary,
  formatEventTimeRange,
  formatStubEndTime,
  formatTicketStatus,
  getTicketState,
  isPreLive,
  resolveMemberStripe,
  shownMemberIds,
  toBeijingDateKey,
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
    expect(toBeijingDateKey(utcMidnightBj)).toBe("2026-11-21");
    expect(formatBeijingTime(utcMidnightBj)).toBe("00:00");
    expect(toBeijingDateKey(utcMidnightBj - 1)).toBe("2026-11-20");
    expect(formatBeijingTime(utcMidnightBj - 1)).toBe("23:59");
  });

  it("keeps a timed event ending exactly at Beijing 00:00:00 on its starting day only", () => {
    const ev = makeEvent({
      startAt: bjSec(2026, 11, 20, 20, 0),
      endAt: bjSec(2026, 11, 21, 0, 0),
    });
    expect(eventDateKeys(ev)).toEqual(["2026-11-20"]);
    expect(formatStubEndTime(ev)).toBe("24:00");
    expect(formatEventTimeRange(ev)).toBe("2026年11月20日（周五） 20:00 – 24:00");
  });

  it("assigns a timed event crossing past Beijing 00:00:00 to both days", () => {
    const ev = makeEvent({
      startAt: bjSec(2026, 11, 20, 23, 0),
      endAt: bjSec(2026, 11, 21, 1, 0),
    });
    expect(eventDateKeys(ev)).toEqual(["2026-11-20", "2026-11-21"]);
    expect(formatStubEndTime(ev)).toBe("01:00");
  });

  it("handles single-day and multi-day all-day events with exclusive endDate", () => {
    const single = makeEvent({
      allDay: true,
      startAt: null,
      endAt: null,
      startDate: "2026-11-20",
      endDate: "2026-11-21",
    });
    expect(eventDateKeys(single)).toEqual(["2026-11-20"]);

    const multi = makeEvent({
      allDay: true,
      startAt: null,
      endAt: null,
      startDate: "2026-11-20",
      endDate: "2026-11-23",
    });
    expect(eventDateKeys(multi)).toEqual(["2026-11-20", "2026-11-21", "2026-11-22"]);

    const noEnd = makeEvent({
      allDay: true,
      startAt: null,
      endAt: null,
      startDate: "2026-11-20",
      endDate: null,
    });
    expect(eventDateKeys(noEnd)).toEqual(["2026-11-20"]);
  });
});

describe("getTicketState & formatTicketStatus", () => {
  const start = bjSec(2026, 11, 20, 20, 0);
  const end = bjSec(2026, 11, 20, 22, 0);
  const ev = makeEvent({ startAt: start, endAt: end });

  it("returns upcoming before the 15-minute pre-live window", () => {
    expect(getTicketState(ev, start - 901)).toBe("upcoming");
    expect(isPreLive(ev, start - 901)).toBe(false);
    expect(formatTicketStatus(ev, start - 7200)).toBe("2 小时后");
    expect(formatTicketStatus(ev, start - 1800)).toBe("30 分钟后");
  });

  it("returns live during the 15-minute lead window and live slot, and ended at exact endAt", () => {
    expect(getTicketState(ev, start - 900)).toBe("live");
    expect(isPreLive(ev, start - 900)).toBe(true);
    expect(formatTicketStatus(ev, start - 720)).toBe("还有 12 分钟");

    expect(getTicketState(ev, start)).toBe("live");
    expect(isPreLive(ev, start)).toBe(false);
    expect(formatTicketStatus(ev, start + 600)).toBe("直播时段中");

    expect(getTicketState(ev, end - 1)).toBe("live");
    expect(getTicketState(ev, end)).toBe("ended");
    expect(formatTicketStatus(ev, end)).toBe("已结束");
  });

  it("always returns cancelled when status is cancelled", () => {
    const cancelled = makeEvent({ startAt: start, endAt: end, status: "cancelled" });
    expect(getTicketState(cancelled, start + 300)).toBe("cancelled");
    expect(formatTicketStatus(cancelled, start + 300)).toBe("已取消");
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
    expect(getTicketState(allDay, bjSec(2026, 11, 19, 12, 0))).toBe("upcoming");
    expect(formatTicketStatus(allDay, bjSec(2026, 11, 19, 12, 0))).toBe("明天");

    expect(getTicketState(allDay, bjSec(2026, 11, 20, 12, 0))).toBe("upcoming");
    expect(formatTicketStatus(allDay, bjSec(2026, 11, 20, 12, 0))).toBe("今日全天");

    expect(getTicketState(allDay, bjSec(2026, 11, 21, 0, 0))).toBe("ended");
    expect(formatTicketStatus(allDay, bjSec(2026, 11, 21, 0, 0))).toBe("已结束");
  });
});

describe("buildMonthGrid & buildWeekStrip", () => {
  it("builds a 42-cell Monday-Sunday grid with prev/next month padding and dot/followed stats", () => {
    const nowSec = bjSec(2026, 11, 20, 18, 0);
    const events: CalendarEventItem[] = [
      // 4 different members on 2026-11-20 -> dots capped at 3
      makeEvent({ id: "e1", memberIds: ["diana"], startAt: bjSec(2026, 11, 20, 19, 0), endAt: bjSec(2026, 11, 20, 20, 0) }),
      makeEvent({ id: "e2", memberIds: ["eileen", "bella"], startAt: bjSec(2026, 11, 20, 20, 0), endAt: bjSec(2026, 11, 20, 21, 0) }),
      makeEvent({ id: "e3", memberIds: ["fiona"], startAt: bjSec(2026, 11, 20, 21, 0), endAt: bjSec(2026, 11, 20, 22, 0) }),
      // Cancelled event on 2026-11-21 -> excluded from count, dots, and hasFollowedActive
      makeEvent({ id: "e4", memberIds: ["gladys"], status: "cancelled", startAt: bjSec(2026, 11, 21, 20, 0), endAt: bjSec(2026, 11, 21, 22, 0) }),
      // Ended followed event on 2026-11-19 -> counted in dots/count, but hasFollowedActive must be false
      makeEvent({ id: "e5", memberIds: ["diana"], startAt: bjSec(2026, 11, 19, 20, 0), endAt: bjSec(2026, 11, 19, 22, 0) }),
      // Group stream in December padding cell
      makeEvent({ id: "e6", memberIds: ["asoul"], startAt: bjSec(2026, 12, 1, 20, 0), endAt: bjSec(2026, 12, 1, 22, 0) }),
    ];

    // November 2026 starts on Sunday -> 6 trailing October days + 30 November days + 6 December days = 42
    const grid = buildMonthGrid(2026, 11, events, {
      todayKey: "2026-11-20",
      selectedDate: "2026-11-20",
      nowSec,
      isFollowed: (ev) => ev.memberIds.includes("diana") || ev.memberIds.includes("gladys"),
    });

    expect(grid).toHaveLength(42);
    expect(grid[0]).toMatchObject({ date: "2026-10-26", weekday: 0, inMonth: false });
    expect(grid[6]).toMatchObject({ date: "2026-11-01", weekday: 6, inMonth: true, isWeekend: true });
    expect(grid[41]).toMatchObject({ date: "2026-12-06", weekday: 6, inMonth: false });

    const nov20 = grid.find((c) => c.date === "2026-11-20")!;
    expect(nov20.isToday).toBe(true);
    expect(nov20.isSelected).toBe(true);
    expect(nov20.count).toBe(3);
    expect(nov20.dots).toEqual([MEMBER_COLORS["嘉然"], MEMBER_COLORS["乃琳"], MEMBER_COLORS["贝拉"]]);
    expect(nov20.hasFollowedActive).toBe(true);

    const nov21 = grid.find((c) => c.date === "2026-11-21")!;
    expect(nov21.count).toBe(0);
    expect(nov21.dots).toEqual([]);
    expect(nov21.hasFollowedActive).toBe(false);

    const nov19 = grid.find((c) => c.date === "2026-11-19")!;
    expect(nov19.count).toBe(1);
    expect(nov19.hasFollowedActive).toBe(false);

    const dec01 = grid.find((c) => c.date === "2026-12-01")!;
    expect(dec01.inMonth).toBe(false);
    expect(dec01.dots).toEqual([FIVE_MEMBER_DOT_BG]);
  });

  it("builds a 7-cell Monday-Sunday week strip around anchorDate", () => {
    const nowSec = bjSec(2026, 11, 22, 12, 0);
    // 2026-11-22 is Sunday -> week is 2026-11-16 (Mon) .. 2026-11-22 (Sun)
    const strip = buildWeekStrip("2026-11-22", [], {
      todayKey: "2026-11-20",
      selectedDate: "2026-11-22",
      nowSec,
      isFollowed: () => false,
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
    const agenda = buildDayAgenda(events, "2026-11-20", nowSec);
    expect(agenda.dayEvents.map((e) => e.id)).toEqual(["d1"]);
    // Skips cancelled c1 on Nov 23, takes g1 (Nov 21), o1 (Nov 22), f1 (Nov 24), caps at 3 (drops s1)
    expect(agenda.upcomingAfter.map((item) => [item.date, item.event.id])).toEqual([
      ["2026-11-21", "g1"],
      ["2026-11-22", "o1"],
      ["2026-11-24", "f1"],
    ]);
  });

  it("groups week agenda Monday through Sunday for the selected date", () => {
    const week = buildWeekAgenda(events, "2026-11-20", "2026-11-20");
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
    expect(resolveMemberStripe(["asoul"], false)).toBe(FIVE_MEMBER_BAR_BG);
    // A show on the A-SOUL account with three members named: their colours, not all five.
    expect(resolveMemberStripe(["diana", "eileen", "bella", "asoul"], false)).toBe(
      resolveMemberStripe(["diana", "eileen", "bella"], false),
    );
    expect(shownMemberIds(["diana", "eileen", "bella", "asoul"])).toEqual(["diana", "eileen", "bella"]);
    expect(shownMemberIds(["asoul"])).toEqual(["asoul"]);
    expect(resolveMemberStripe(["diana", "eileen", "bella", "fiona", "gladys"], false)).toBe(FIVE_MEMBER_BAR_BG);
    expect(resolveMemberStripe(["diana"], true)).toBe("var(--c-200)");
  });

  it("formats a plain-text summary including Beijing time, members, location, and live link", () => {
    const ev = makeEvent({
      title: "晚间歌回",
      location: "B站直播间",
      memberIds: ["diana"],
      links: { live: "https://live.bilibili.com/22637261", original: null, replay: null },
    });
    const summary = formatEventSummary(ev);
    expect(summary).toContain("【直播】晚间歌回");
    expect(summary).toContain("2026年11月20日（周五） 20:00 – 22:00（北京时间）");
    expect(summary).toContain("成员：嘉然");
    expect(summary).toContain("地点：B站直播间");
    expect(summary).toContain("https://live.bilibili.com/22637261");
  });
});
