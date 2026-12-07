import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { Api, LiveTicket, PlayerStatus } from "../net/api";
import { economy, type Economy } from "./economy";
import { attempt, presenceTicketNew, status } from "./player";
import { dismissTicketNotice, mergeTickets, ticketNotice } from "./tickets";

vi.mock("./player", async () => {
  const { ref, shallowRef } = await import("vue");
  return { status: ref(null), presenceTicketNew: shallowRef([]), attempt: vi.fn() };
});

function ticket(eventId: string, watchedSeconds = 60): LiveTicket {
  return {
    eventId, watchedSeconds, title: eventId, type: "radio", memberIds: ["diana"],
    date: "2026-12-07", earnedAt: 1796630400,
  };
}

const seen = vi.fn();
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
  vi.mocked(attempt).mockImplementation(async (run) => {
    try {
      return { ok: true, value: await run({ seeTicket: seen } as unknown as Api) };
    } catch (error) {
      return { ok: false, error };
    }
  });
  await nextTick();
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
