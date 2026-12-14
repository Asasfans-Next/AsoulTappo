import { describe, expect, it } from "vitest";
import { liveTitle } from "../../calendar/title";
import type { CalendarEventItem } from "../../calendar/types";
import type { LiveTicket, TicketMakeupOffer } from "../../net/api";
import {
  folderEntries, folderSummary, MAKEUP_OPENS_SEC, makeupDaysLeft, ticketNumbers, watchingEntries, type FolderEntry, type FolderInput,
} from "./folder";

/** 2026-12-01 00:00 China time. */
const DEC1 = Date.UTC(2026, 10, 30, 16) / 1000;
const DAY = 86400;
const at = (day: number, hour = 20) => DEC1 + (day - 1) * DAY + hour * 3600;

function live(id: string, day: number, extra: Partial<CalendarEventItem> = {}): CalendarEventItem {
  const startAt = at(day);
  return {
    id, revision: 1, title: `【日常】嘉然直播: 节目${id}`, description: "", location: "", categories: [], label: "日常",
    kind: "live", status: "confirmed", memberIds: ["diana"], pinned: false, allDay: false, startAt, endAt: startAt + 3600,
    startDate: null, endDate: null, links: {}, ...extra,
  } as CalendarEventItem;
}
function ticket(id: string, day: number, extra: Partial<LiveTicket> = {}): LiveTicket {
  return {
    eventId: id, date: `2026-12-${String(day).padStart(2, "0")}`, startAt: at(day), memberIds: ["diana"], type: "regular",
    title: id, watchedSeconds: 1200, earnedAt: at(day) + 900, ...extra,
  };
}
function offer(id: string, day: number, price = 30): TicketMakeupOffer {
  return { eventId: id, date: `2026-12-${String(day).padStart(2, "0")}`, startAt: at(day), memberIds: ["diana"], type: "regular", title: id, price };
}
const input = (over: Partial<FolderInput>): FolderInput => ({
  events: [], tickets: [], offers: [], monthKey: "2026-12", nowSec: at(20), zone: "beijing", ...over,
});
const brief = (list: FolderEntry[]) => list.map((e) => `${e.id}:${e.state}`);

describe("folderEntries", () => {
  it("lists every member broadcast of the month that is over, oldest first, held, to make up for, or missed", () => {
    const list = folderEntries(input({
      events: [live("a", 2), live("b", 5), live("c", 9), live("d", 15)],
      tickets: [ticket("a", 2)],
      offers: [offer("d", 15)],
    }));
    expect(brief(list)).toEqual(["a:held", "b:missed", "c:missed", "d:makeup"]);
    expect(list[3]!.offer?.price).toBe(30);
    expect(list[0]!.ticket?.watchedSeconds).toBe(1200);
    expect(list[0]!.end).toBe(at(2) + 3600);
  });

  it("leaves out broadcasts still to come, going on, just ended, cancelled, all-day, not live or without a member", () => {
    const now = at(20);
    const list = folderEntries(input({
      nowSec: now,
      tickets: [ticket("a", 1)],
      events: [
        live("a", 1),
        live("later", 25),
        live("going", 20, { startAt: now - 600, endAt: now + 600 }),
        live("ending", 20, { startAt: now - 4000, endAt: now - MAKEUP_OPENS_SEC + 5 }),
        live("ended", 20, { startAt: now - 4000, endAt: now - MAKEUP_OPENS_SEC - 5 }),
        live("off", 3, { status: "cancelled" }),
        live("allday", 4, { allDay: true }),
        live("other", 5, { kind: "other" as CalendarEventItem["kind"] }),
        live("nobody", 6, { memberIds: ["someone"] }),
      ],
    }));
    expect(brief(list)).toEqual(["a:held", "ended:missed"]);
  });

  it("keeps a ticket earned while its broadcast still runs, and an offer before the schedule's own end", () => {
    const now = at(20);
    const list = folderEntries(input({
      nowSec: now,
      events: [live("going", 20, { startAt: now - 1200, endAt: now + 600 }), live("open", 19, { endAt: null })],
      tickets: [ticket("going", 20, { startAt: now - 1200 })],
      offers: [offer("open", 19)],
    }));
    expect(brief(list)).toEqual(["open:makeup", "going:held"]);
    // Without an end in the schedule it is taken to run two hours.
    expect(list[0]!.end).toBe(at(19) + 7200);
  });

  it("starts at the save's first ticket or offer: broadcasts before it are nobody's to have missed", () => {
    const list = folderEntries(input({ events: [live("a", 2), live("b", 5), live("c", 9)], tickets: [ticket("b", 5)] }));
    expect(brief(list)).toEqual(["b:held", "c:missed"]);
    expect(folderEntries(input({ events: [live("a", 2)] }))).toEqual([]);
  });

  it("keeps the month's tickets and offers the schedule no longer has, and none of another month", () => {
    const list = folderEntries(input({
      tickets: [ticket("gone", 3), { ...ticket("nov", 1), date: "2026-11-30", startAt: DEC1 - DAY }],
      offers: [offer("gone-offer", 4)],
    }));
    expect(brief(list)).toEqual(["gone:held", "gone-offer:makeup"]);
    expect(list.map((e) => e.end)).toEqual([null, null]);
  });

  it("counts a group stream and a two-member broadcast once each", () => {
    const list = folderEntries(input({
      events: [live("duo", 3, { memberIds: ["diana", "bella"] }), live("group", 4, { memberIds: ["asoul"] })],
      tickets: [ticket("duo", 3)],
    }));
    expect(brief(list)).toEqual(["duo:held", "group:missed"]);
    expect(list[0]!.members).toEqual(["diana", "bella"]);
  });
});

describe("ticketNumbers", () => {
  it("numbers the save's tickets from its first", () => {
    const n = ticketNumbers([ticket("c", 9), ticket("a", 2), ticket("b", 5)], "beijing");
    expect([n.get("a"), n.get("b"), n.get("c")]).toEqual([1, 2, 3]);
  });
});

describe("folderSummary", () => {
  it("counts the tickets held, and is full once every broadcast over is held", () => {
    const some = folderEntries(input({ events: [live("a", 2), live("b", 5)], tickets: [ticket("a", 2)], offers: [offer("b", 5)] }));
    expect(folderSummary(some)).toEqual({ held: 1, full: false });
    const all = folderEntries(input({ events: [live("a", 2), live("b", 5)], tickets: [ticket("a", 2), ticket("b", 5)] }));
    expect(folderSummary(all)).toEqual({ held: 2, full: true });
  });
  it("is not full with nothing in the month", () => {
    expect(folderSummary([])).toEqual({ held: 0, full: false });
  });
});

describe("makeupDaysLeft", () => {
  const end = at(10, 21);
  it("counts the days until the server stops taking it, the last one as one", () => {
    expect(makeupDaysLeft(end, 7, end + 600)).toBe(7);
    expect(makeupDaysLeft(end, 7, end + 6 * DAY + 3600)).toBe(1);
    expect(makeupDaysLeft(end, 7, end + 7 * DAY - 1)).toBe(1);
  });
  it("has nothing to say without the end or the terms", () => {
    expect(makeupDaysLeft(null, 7, end)).toBeNull();
    expect(makeupDaysLeft(end, undefined, end)).toBeNull();
  });
});

describe("watchingEntries", () => {
  const now = at(20) + 600;
  const on = (id: string, extra: Partial<CalendarEventItem> = {}) => live(id, 20, extra);
  const watching = (...ids: string[]) => ids.map((eventId) => ({ eventId, watchedSeconds: 120 }));

  it("shows the broadcasts on now from the schedule, in the server's order", () => {
    const a = on("a");
    const list = watchingEntries({
      watching: watching("b", "a"), events: [a, on("b", { memberIds: ["asoul"] })], tickets: [], nowSec: now,
      zone: "beijing",
    });
    expect(list.map((e) => e.id)).toEqual(["b", "a"]);
    expect(list[0]).toMatchObject({ date: "2026-12-20", members: ["asoul"], label: "日常", end: at(20) + 3600 });
    expect(list[1]!.title).toBe(liveTitle(a.title, a.label));
  });

  it("leaves out a broadcast held, not in the schedule, not on now, or of no member", () => {
    const list = watchingEntries({
      watching: watching("held", "gone", "ended", "later", "other"),
      events: [
        on("held"), live("ended", 19), on("later", { startAt: now + 600, endAt: now + 4200 }),
        on("other", { memberIds: ["carol"] }),
      ],
      tickets: [ticket("held", 20)], nowSec: now, zone: "beijing",
    });
    expect(list).toEqual([]);
  });
});
