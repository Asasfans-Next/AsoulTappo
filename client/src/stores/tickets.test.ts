import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { nextTick } from "vue";
import { ApiError, type Api, type LiveTicket, type PlayerStatus } from "../net/api";
import { economy, type Economy } from "./economy";
import { attempt, presenceTicketNew, status } from "./player";
import {
  buyTicketMakeup, countUnseenTickets, dismissTicketNotice, joinTicketRun, markTicketsSeen, mergeTickets, refreshTicketFolder, ticketBuyError,
  ticketFolder, ticketNotice, ticketsReadAt, ticketsSeenAt, unseenTicketCount, watchedBy,
} from "./tickets";

vi.mock("./player", async () => {
  const { ref, shallowRef } = await import("vue");
  return { status: ref(null), online: ref(true), presenceTicketNew: shallowRef([]), attempt: vi.fn() };
});

function ticket(eventId: string, watchedSeconds = 60): LiveTicket {
  return {
    eventId, watchedSeconds, title: eventId, type: "radio", memberIds: ["diana"],
    date: "2026-12-07", earnedAt: 1796630400,
  };
}

const seen = vi.fn();
const purchase = vi.fn();
const readFolder = vi.fn();
const send = async (...offers: LiveTicket[]) => {
  presenceTicketNew.value = offers;
  await nextTick();
};

beforeEach(async () => {
  economy.value = null;
  await send();
  status.value = { player: "first" } as PlayerStatus;
  economy.value = { tickets: { enabled: true, minutes: 15 } } as Economy;
  seen.mockReset();
  purchase.mockReset();
  readFolder.mockReset();
  vi.mocked(attempt).mockImplementation(async (run) => {
    try {
      return { ok: true, value: await run({ seeTicket: seen, makeupTicket: purchase, tickets: readFolder } as unknown as Api) };
    } catch (error) {
      return { ok: false, error };
    }
  });
  await nextTick();
});

describe("makeup tickets", () => {
  const offer = { ...ticket("missed"), price: 300 };

  it("replaces the offer with its stamped ticket and updates the desk balance", async () => {
    status.value = { player: "first", shards: 350 } as PlayerStatus;
    ticketFolder.value = { tickets: [], makeupOffers: [offer], yearCounts: { diana: 0 } };
    const earned = { ...ticket("missed", 20), makeup: true };
    purchase.mockResolvedValue({ ticket: earned, shards: 50 });
    readFolder.mockResolvedValue({ tickets: [earned], makeupOffers: [], yearCounts: { diana: 0 } });
    await Promise.all([buyTicketMakeup(offer), buyTicketMakeup(offer)]);
    expect(purchase).toHaveBeenCalledExactlyOnceWith("missed", 300);
    expect(ticketFolder.value).toEqual({ tickets: [earned], makeupOffers: [], yearCounts: { diana: 0 } });
    expect(status.value?.shards).toBe(50);
    expect(ticketNotice.value).toBeUndefined();
  });

  it("keeps the offer and balance when the server refuses the purchase", async () => {
    status.value = { player: "first", shards: 50 } as PlayerStatus;
    const folder = { tickets: [], makeupOffers: [offer], yearCounts: {} };
    ticketFolder.value = folder;
    purchase.mockRejectedValue(new ApiError(409, "no_shards", "碎片不足"));
    readFolder.mockResolvedValue(folder);
    await buyTicketMakeup(offer);
    expect(ticketBuyError.value).toBe("碎片不足");
    expect(ticketFolder.value).toEqual(folder);
    expect(status.value?.shards).toBe(50);
  });
});

describe("live tickets", () => {
  it("merges by event and preserves the greatest attendance duration", () => {
    expect(mergeTickets([ticket("one", 80), ticket("two")],
      [ticket("one", 60), ticket("two", 90), ticket("three")]))
      .toEqual([ticket("one", 80), ticket("two", 90), ticket("three")]);
  });

  it("shows each pending ticket in order and acknowledges only the dismissed one", async () => {
    seen.mockResolvedValue({});
    await send(ticket("one"), ticket("two"));
    await send(ticket("one", 80), ticket("two"), ticket("three"));
    expect(ticketNotice.value).toEqual(ticket("one", 80));
    expect(seen).not.toHaveBeenCalled();
    dismissTicketNotice("one");
    expect(seen).toHaveBeenCalledExactlyOnceWith("one");
    expect(ticketNotice.value).toEqual(ticket("two"));
    await send(ticket("two"), ticket("three"));
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("retries a lost confirmation when a heartbeat repeats it, without showing it twice", async () => {
    seen.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
    await send(ticket("one"));
    dismissTicketNotice("one");
    await nextTick();
    await send(ticket("one", 80));
    expect(ticketNotice.value).toBeUndefined();
    expect(seen.mock.calls).toEqual([["one"], ["one"]]);
    await send();
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it("clears pending notifications when changing saves or disabling tickets", async () => {
    await send(ticket("one"));
    status.value = { player: "second" } as PlayerStatus;
    await send();
    expect(ticketNotice.value).toBeUndefined();
    await send(ticket("two"));
    economy.value = { tickets: { enabled: false } } as Economy;
    await nextTick();
    expect(ticketNotice.value).toBeUndefined();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("ticket progress", () => {
  it("counts on from the last read, stops at the broadcast's end and holds full at the requirement", () => {
    const readAt = 1_000_000;
    expect(watchedBy(120, readAt, readAt + 30_500, 900)).toBe(150);
    expect(watchedBy(120, readAt, readAt - 5_000, 900)).toBe(120);
    expect(watchedBy(120, readAt, readAt + 600_000, 900, readAt / 1000 + 60)).toBe(180);
    expect(watchedBy(880, readAt, readAt + 60_000, 900)).toBe(900);
  });

  it("counts an old read on by no more than a little over the time between reads", () => {
    expect(watchedBy(120, 1_000_000, 1_000_000 + 3_600_000, 900)).toBe(210);
  });

  it("drops a quiet read that another read overtook, and takes one that came back alone", async () => {
    const old = { tickets: [], yearCounts: {}, requiredSeconds: 900, watching: [{ eventId: "on", watchedSeconds: 60 }] };
    const fresh = { ...old, watching: [{ eventId: "on", watchedSeconds: 120 }] };
    let answer!: (folder: typeof old) => void;
    readFolder.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const quiet = refreshTicketFolder();
    ticketFolder.value = fresh;
    answer(old);
    await quiet;
    expect(ticketFolder.value).toBe(fresh);

    readFolder.mockResolvedValueOnce(old);
    await refreshTicketFolder();
    expect(ticketFolder.value).toBe(old);
    expect(ticketsReadAt.value).toBeGreaterThan(0);
  });
});

describe("tickets not yet looked at in the folder", () => {
  const at = (eventId: string, earnedAt: number, makeup = false): LiveTicket => ({ ...ticket(eventId), earnedAt, makeup });

  it("counts tickets earned live after the mark, none before the folder was first read", () => {
    const tickets = [at("old", 100), at("new", 300), at("bought", 400, true)];
    expect(countUnseenTickets(tickets, null)).toBe(0);
    expect(countUnseenTickets(tickets, 200)).toBe(1);
    expect(countUnseenTickets(tickets, 300)).toBe(0);
  });

  it("starts from the folder first read for a save and clears when marked", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    status.value = { player: "badge" } as PlayerStatus;
    await nextTick();
    expect(ticketsSeenAt.value).toBeNull();
    ticketFolder.value = { tickets: [at("old", 100)], yearCounts: {} };
    await nextTick();
    expect(ticketsSeenAt.value).toBe(100);
    ticketFolder.value = { tickets: [at("old", 100), at("new", 300)], yearCounts: {} };
    expect(unseenTicketCount.value).toBe(1);
    markTicketsSeen();
    expect(unseenTicketCount.value).toBe(0);
    status.value = { player: "other" } as PlayerStatus;
    await nextTick();
    expect(ticketsSeenAt.value).toBeNull();
    status.value = { player: "badge" } as PlayerStatus;
    await nextTick();
    expect(ticketsSeenAt.value).toBe(300);
  });
  it("keeps a ticket earned in this run new when the folder is first read, and marks a month at a time", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    status.value = { player: "fresh" } as PlayerStatus;
    await nextTick();
    const now = Math.floor(Date.now() / 1000);
    const november = { ...at("nov", 100), date: "2026-11-20" };
    ticketFolder.value = { tickets: [november, at("tonight", now + 60)], yearCounts: {} };
    await nextTick();
    expect(ticketsSeenAt.value).toBe(100);
    expect(unseenTicketCount.value).toBe(1);
    markTicketsSeen((t) => t.date.startsWith("2026-11"));
    expect(unseenTicketCount.value).toBe(1);
    markTicketsSeen();
    expect(unseenTicketCount.value).toBe(0);
  });
  it("counts from the run the desk started when the window was opened later", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
    });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const now = Math.floor(Date.now() / 1000);
    joinTicketRun(now - 3600);
    onTestFinished(() => joinTicketRun(now));
    status.value = { player: "late-panel" } as PlayerStatus;
    await nextTick();
    ticketFolder.value = { tickets: [at("before", now - 7200), at("earlier-tonight", now - 600)], yearCounts: {} };
    await nextTick();
    expect(ticketsSeenAt.value).toBe(now - 7200);
    expect(unseenTicketCount.value).toBe(1);
  });
});
