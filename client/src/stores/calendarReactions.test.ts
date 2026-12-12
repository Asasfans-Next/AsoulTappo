import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";

const BASE_NOW = new Date("2026-12-10T04:00:00Z").getTime();
const BASE = "http://127.0.0.1:8000";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("calendar reactions", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW);
    const stored = new Map([["asoultappo.settings.v1", JSON.stringify({ serverUrl: BASE })]]);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    });
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keys a broadcast by the Monday of its week in Beijing time", async () => {
    const { reactionWeek } = await import("./calendarReactions");
    const at = (iso: string) => ({ startAt: Math.floor(new Date(iso).getTime() / 1000), startDate: null });
    expect(reactionWeek(at("2026-12-13T23:30:00+08:00"))).toBe("2026-12-07");
    expect(reactionWeek(at("2026-12-14T00:30:00+08:00"))).toBe("2026-12-14");
    // Sunday night in Los Angeles is Monday in Beijing.
    expect(reactionWeek(at("2026-12-13T20:00:00-08:00"))).toBe("2026-12-14");
    expect(reactionWeek({ startAt: null, startDate: "2026-12-10" })).toBe("2026-12-07");
    expect(reactionWeek({ startAt: null, startDate: null })).toBeNull();
  });

  it("asks the server for a week and keeps what is well formed", async () => {
    const store = await import("./calendarReactions");
    fetchMock.mockResolvedValueOnce(json({
      week: "2026-12-07",
      reactions: {
        a: [{ emoji: "🍓", count: 23 }, { emoji: "🤤", count: 0 }, { emoji: "", count: 2 }, "🍓", { emoji: "⭐️", count: 1, x: 1 }],
        b: [],
        c: "nope",
      },
    }));
    const got = await store.loadCalendarReactions("2026-12-07");
    expect(fetchMock.mock.calls[0]![0]).toBe(`${BASE}/api/calendar/reactions?week=2026-12-07`);
    expect(got).toEqual({ week: "2026-12-07", reactions: { a: [{ emoji: "🍓", count: 23 }, { emoji: "⭐️", count: 1 }], b: [] } });
    expect(store.calendarReactions.get("a")).toEqual([{ emoji: "🍓", count: 23 }, { emoji: "⭐️", count: 1 }]);
    expect(store.calendarReactions.get("b")).toEqual([]);
    expect(store.calendarReactions.has("c")).toBe(false);

    fetchMock.mockResolvedValueOnce(json({ detail: { code: "no_reactions" } }, 404));
    expect(await store.loadCalendarReactions("2026-12-07")).toBe("off");
    fetchMock.mockResolvedValueOnce(json({ detail: {} }, 422));
    expect(await store.loadCalendarReactions("2026-12-07")).toBeNull();
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    expect(await store.loadCalendarReactions("2026-12-07")).toBeNull();
    expect(await store.loadCalendarReactions("2026-12-7")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(store.calendarReactions.get("a")?.[0]?.count).toBe(23);
  });

  it("keeps the weeks in sight fresh while the page is", async () => {
    const store = await import("./calendarReactions");
    fetchMock.mockImplementation(async (url: string) => json({ week: url.slice(-10), reactions: {} }));
    const weeks = ref(["2026-12-07"]);
    const active = ref(true);
    const scope = effectScope();
    scope.run(() => store.useCalendarReactions(() => weeks.value, () => active.value));
    await nextTick();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    weeks.value = ["2026-12-07", "2026-12-14"];
    await nextTick();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      `${BASE}/api/calendar/reactions?week=2026-12-07`,
      `${BASE}/api/calendar/reactions?week=2026-12-14`,
    ]);
    // Back to a week seen a moment ago: it is still fresh.
    weeks.value = ["2026-12-07"];
    await nextTick();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(store.REACTIONS_FRESH_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    active.value = false;
    await vi.advanceTimersByTimeAsync(store.REACTIONS_FRESH_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    active.value = true;
    await nextTick();
    expect(fetchMock).toHaveBeenCalledTimes(4);

    scope.stop();
    await vi.advanceTimersByTimeAsync(store.REACTIONS_FRESH_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("stops asking a server without reactions until the server changes", async () => {
    const store = await import("./calendarReactions");
    const { settings } = await import("./settings");
    fetchMock.mockResolvedValue(json({ detail: { code: "no_reactions" } }, 404));
    const weeks = ref(["2026-12-07"]);
    const scope = effectScope();
    scope.run(() => store.useCalendarReactions(() => weeks.value, () => true));
    await nextTick();
    await Promise.resolve();
    weeks.value = ["2026-12-07", "2026-12-14"];
    await nextTick();
    await vi.advanceTimersByTimeAsync(store.REACTIONS_FRESH_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    store.calendarReactions.set("a", []);
    settings.serverUrl = "http://127.0.0.1:9000";
    await nextTick();
    expect(store.calendarReactions.size).toBe(0);
    await vi.advanceTimersByTimeAsync(store.REACTIONS_FRESH_MS);
    expect(fetchMock.mock.calls.slice(1).map((c) => c[0])).toEqual([
      "http://127.0.0.1:9000/api/calendar/reactions?week=2026-12-07",
      "http://127.0.0.1:9000/api/calendar/reactions?week=2026-12-14",
    ]);
    scope.stop();
  });

  it("drops what the last server answers after the server changed", async () => {
    const store = await import("./calendarReactions");
    const { settings } = await import("./settings");
    const answers: ((res: Response) => void)[] = [];
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => answers.push(resolve)));
    const weeks = ref(["2026-12-07"]);
    const scope = effectScope();
    scope.run(() => store.useCalendarReactions(() => weeks.value, () => true));
    await nextTick();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    settings.serverUrl = "http://127.0.0.1:9000";
    await nextTick();
    answers[0]!(json({ week: "2026-12-07", reactions: { a: [{ emoji: "🍓", count: 3 }] } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.calendarReactions.size).toBe(0);

    // The last server had none to pass on: the new one is still asked.
    weeks.value = ["2026-12-14"];
    await nextTick();
    settings.serverUrl = BASE;
    await nextTick();
    answers[1]!(json({ detail: { code: "no_reactions" } }, 404));
    await vi.advanceTimersByTimeAsync(store.REACTIONS_FRESH_MS);
    expect(fetchMock.mock.calls.at(-1)![0]).toBe(`${BASE}/api/calendar/reactions?week=2026-12-14`);
    answers.at(-1)!(json({ week: "2026-12-14", reactions: { b: [{ emoji: "⭐️", count: 1 }] } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.calendarReactions.get("b")).toEqual([{ emoji: "⭐️", count: 1 }]);
    scope.stop();
  });
});
