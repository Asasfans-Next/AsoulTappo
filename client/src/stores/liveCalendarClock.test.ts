import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { DEFAULT_CALENDAR_MEMBERS, type CalendarEventItem, type CalendarResponse } from "../calendar/types";

const notifyMock = vi.hoisted(() => vi.fn<(title: string, body: string) => Promise<boolean>>(async () => true));
const tuneMock = vi.hoisted(() => vi.fn());

vi.mock("../composables/tauri", async () => {
  const actual = await vi.importActual<typeof import("../composables/tauri")>("../composables/tauri");
  return { ...actual, notify: notifyMock };
});

vi.mock("../audio/sfx", async () => {
  const actual = await vi.importActual<typeof import("../audio/sfx")>("../audio/sfx");
  return { ...actual, pomodoroTune: tuneMock };
});

const FIRED_KEY = "asoultappo.calendar.fired.v1";
const MIN = 60_000;
const BASE_MS = new Date("2026-11-29T12:00:00Z").getTime();
const BASE_SEC = Math.floor(BASE_MS / 1000);

function makeEvent(overrides: Partial<CalendarEventItem> = {}): CalendarEventItem {
  return {
    id: "live-1",
    revision: 1,
    title: "贝拉舞蹈专场",
    description: "",
    location: "",
    categories: ["直播"],
    label: null,
    kind: "live",
    status: "confirmed",
    memberIds: ["bella"],
    pinned: false,
    allDay: false,
    startAt: BASE_SEC + 10 * 60,
    endAt: BASE_SEC + 130 * 60,
    startDate: null,
    endDate: null,
    links: { live: "https://live.bilibili.com/22632424", original: null, replay: null },
    ...overrides,
  };
}

function makeSnapshot(events: CalendarEventItem[], serverTime = BASE_SEC): CalendarResponse {
  return {
    version: "1",
    serverTime,
    timezone: "Asia/Shanghai",
    window: { from: "2026-11-22", until: "2026-12-30" },
    stale: false,
    members: { ...DEFAULT_CALENDAR_MEMBERS },
    events,
  };
}

describe("liveCalendarClock", () => {
  let stored: Map<string, string>;
  let stops: (() => void)[] = [];

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(BASE_MS);
    notifyMock.mockReset().mockResolvedValue(true);
    tuneMock.mockReset();
    stored = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    });
    vi.stubGlobal("window", Object.assign(new EventTarget(), { location: { search: "" } }));
  });

  afterEach(() => {
    stops.forEach((s) => s());
    stops = [];
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function setup(opts?: { isAway?: () => boolean; events?: CalendarEventItem[]; serverTime?: number; syncedAt?: number }) {
    const { settings, flushSettings } = await import("./settings");
    const { liveCalendar } = await import("./liveCalendar");
    const { windowVisible } = await import("./activity");
    const pomodoro = await import("./pomodoro");
    const clock = await import("./liveCalendarClock");

    windowVisible.value = true;
    settings.liveRemind = true;
    settings.liveRemindMin = 5;
    settings.liveSound = true;
    settings.liveNotify = false;
    settings.volume = 1;
    settings.liveFollowMembers = ["bella"];
    settings.liveStarred = [];
    flushSettings();
    pomodoro.pomodoro.value = null;

    if (opts?.events) {
      liveCalendar.value = {
        snapshot: makeSnapshot(opts.events, opts.serverTime ?? BASE_SEC),
        syncedAt: opts.syncedAt ?? BASE_MS,
        loading: false,
        error: "",
        unsupported: false,
      };
    }

    stops.push(clock.startLiveCalendarClock({ isAway: opts?.isAway }));
    return { settings, liveCalendar, windowVisible, pomodoro, clock };
  }

  it("uses a single setTimeout capped at 30 minutes and fires exactly at startAt - liveRemindMin", async () => {
    const farEv = makeEvent({ id: "far", startAt: BASE_SEC + 50 * 60, endAt: BASE_SEC + 170 * 60 });
    const ignoredOther = makeEvent({ id: "other", kind: "other", startAt: BASE_SEC + 6 * 60 });
    const ignoredCancelled = makeEvent({ id: "cancelled", status: "cancelled", startAt: BASE_SEC + 6 * 60 });
    const ignoredAllDay = makeEvent({ id: "allday", allDay: true, startAt: BASE_SEC + 6 * 60 });
    const ignoredUnfollowed = makeEvent({ id: "unfollowed", memberIds: ["diana"], startAt: BASE_SEC + 6 * 60 });

    const { clock } = await setup({ events: [farEv, ignoredOther, ignoredCancelled, ignoredAllDay, ignoredUnfollowed] });
    expect(clock.activeLiveAlert.value).toBeNull();
    // Single scheduled timer (capped at 30m for 45m wait).
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(clock.activeLiveAlert.value).toBeNull();
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(14 * MIN + 59_000);
    expect(clock.activeLiveAlert.value).toBeNull();

    await vi.advanceTimersByTimeAsync(1000);
    expect(clock.activeLiveAlert.value?.event.id).toBe("far");
    expect(clock.activeLiveAlert.value?.expiresAt).toBe(clock.activeLiveAlert.value!.firedAt + 25_000);
    expect(tuneMock).toHaveBeenCalledWith("rest");
    expect(JSON.parse(stored.get(FIRED_KEY)!)).toEqual([{ key: `far|${farEv.startAt}`, at: BASE_MS + 45 * MIN }]);
  });

  it("applies server clock skew >= 60s, ignores < 60s jitter, and skips streams past catchup deadline", async () => {
    // Server is 120s ahead of local clock; event starts in 7 min of BASE_SEC (5 min of serverTime) -> fires immediately!
    const ev = makeEvent({ id: "skew", startAt: BASE_SEC + 7 * 60, endAt: BASE_SEC + 67 * 60 });
    const pastCatchup = makeEvent({ id: "too-late", startAt: BASE_SEC - 2000, endAt: BASE_SEC + 3600 });
    const { clock } = await setup({ events: [ev, pastCatchup], serverTime: BASE_SEC + 120, syncedAt: BASE_MS });
    expect(clock.activeLiveAlert.value?.event.id).toBe("skew");

    // Local skew of 30s (< 60s deadband) is treated as 0 offset.
    const { liveCalendar } = await import("./liveCalendar");
    liveCalendar.value = {
      snapshot: makeSnapshot([], BASE_SEC + 30),
      syncedAt: BASE_MS,
      loading: false,
      error: "",
      unsupported: false,
    };
    expect(clock.liveServerNowMs(BASE_MS)).toBe(BASE_MS);
  });

  it("deduplicates fired events by id|startAt, refires on reschedule, and prunes records > 7d / cap 200", async () => {
    const oldAt = BASE_MS - 8 * 24 * 60 * MIN;
    const seed = [
      { key: "stale-old|1", at: oldAt },
      ...Array.from({ length: 205 }, (_, i) => ({ key: `k-${i}|${i}`, at: BASE_MS - (210 - i) * 1000 })),
    ];
    stored.set(FIRED_KEY, JSON.stringify(seed));

    const ev = makeEvent({ id: "resched", startAt: BASE_SEC + 2 * 60, endAt: BASE_SEC + 62 * 60 });
    const { liveCalendar, clock } = await setup({ events: [ev] });
    expect(clock.activeLiveAlert.value?.event.id).toBe("resched");

    const saved = JSON.parse(stored.get(FIRED_KEY)!) as { key: string; at: number }[];
    expect(saved.length).toBeLessThanOrEqual(200);
    expect(saved.some((x) => x.key === "stale-old|1")).toBe(false);
    expect(saved.some((x) => x.key === `resched|${ev.startAt}`)).toBe(true);

    clock.dismissLiveAlert(true);
    expect(clock.activeLiveAlert.value).toBeNull();

    // Same id + startAt must NOT fire again.
    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([{ ...ev }]) };
    expect(clock.activeLiveAlert.value).toBeNull();

    // Rescheduled startAt fires again.
    const moved = makeEvent({ id: "resched", startAt: BASE_SEC + 3 * 60, endAt: BASE_SEC + 63 * 60 });
    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([moved]) };
    expect(clock.activeLiveAlert.value?.event.startAt).toBe(moved.startAt);
  });

  it("dismisses active alert immediately when disabled, unfollowed, unstarred, or cancelled", async () => {
    const ev = makeEvent({ id: "star-only", memberIds: ["diana"], startAt: BASE_SEC + 2 * 60 });
    const { settings, liveCalendar, clock } = await setup({ events: [ev] });
    settings.liveFollowMembers = [];
    settings.liveStarred = [{ id: "star-only", endAt: ev.endAt! }];
    expect(clock.activeLiveAlert.value?.event.id).toBe("star-only");

    // Unstar -> immediate dismiss.
    settings.liveStarred = [];
    expect(clock.activeLiveAlert.value).toBeNull();

    // Follow member and trigger a second event -> cancel in snapshot -> immediate dismiss.
    const ev2 = makeEvent({ id: "cancel-me", memberIds: ["bella"], startAt: BASE_SEC + 2 * 60 });
    settings.liveFollowMembers = ["bella"];
    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([ev2]) };
    expect(clock.activeLiveAlert.value?.event.id).toBe("cancel-me");

    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([{ ...ev2, status: "cancelled" }]) };
    expect(clock.activeLiveAlert.value).toBeNull();

    // Turn off liveRemind -> immediate dismiss.
    const ev3 = makeEvent({ id: "off-me", memberIds: ["bella"], startAt: BASE_SEC + 2 * 60 });
    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([ev3]) };
    expect(clock.activeLiveAlert.value?.event.id).toBe("off-me");
    settings.liveRemind = false;
    expect(clock.activeLiveAlert.value).toBeNull();
  });

  it("queues alerts while hidden or away, replays on return before deadline, and drops expired ones", async () => {
    let away = true;
    const ev = makeEvent({ id: "away-ev", startAt: BASE_SEC + 10 * 60, endAt: BASE_SEC + 70 * 60 });
    const { settings, clock } = await setup({ isAway: () => away, events: [ev] });
    settings.liveNotify = true;
    await nextTick();
    notifyMock.mockClear();

    // Reach fireAtMs (5 min before start) while away: system notify fires, bubble and tune are withheld.
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(notifyMock.mock.calls[0]![0]).toBe("开播提醒");
    expect(clock.activeLiveAlert.value).toBeNull();
    expect(tuneMock).not.toHaveBeenCalled();

    // User returns 8 min later (3 min after start, still before start + 30 min deadline).
    await vi.advanceTimersByTimeAsync(8 * MIN);
    away = false;
    clock.noteLiveCalendarInput();
    expect(clock.activeLiveAlert.value?.event.id).toBe("away-ev");
    expect(tuneMock).toHaveBeenCalledTimes(1);
    clock.dismissLiveAlert(true);

    // Hidden window + return AFTER catch-up deadline -> discarded silently.
    const { windowVisible, liveCalendar } = await import("./liveCalendar").then(async (lc) => ({
      windowVisible: (await import("./activity")).windowVisible,
      liveCalendar: lc.liveCalendar,
    }));
    windowVisible.value = false;
    const nowSec = Math.floor(Date.now() / 1000);
    const evLate = makeEvent({ id: "hidden-late", startAt: nowSec + 5 * 60, endAt: nowSec + 65 * 60 });
    liveCalendar.value = {
      snapshot: makeSnapshot([evLate], nowSec),
      syncedAt: Date.now(),
      loading: false,
      error: "",
      unsupported: false,
    };
    expect(clock.activeLiveAlert.value).toBeNull();
    // Advance 36 min -> past startAt + 1800s deadline.
    await vi.advanceTimersByTimeAsync(36 * MIN);
    windowVisible.value = true;
    expect(clock.activeLiveAlert.value).toBeNull();
  });

  it("respects sound DND matrix and reverts liveNotify when permission is denied", async () => {
    const ev1 = makeEvent({ id: "muted-focus", startAt: BASE_SEC + 2 * 60 });
    const { settings, liveCalendar, pomodoro, clock } = await setup({ events: [] });

    // During pomodoro focus: bubble shows, tune does NOT play.
    pomodoro.pomodoro.value = { phase: "focus", round: 1, from: BASE_MS, until: BASE_MS + 25 * MIN };
    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([ev1]) };
    expect(clock.activeLiveAlert.value?.event.id).toBe("muted-focus");
    expect(tuneMock).not.toHaveBeenCalled();
    clock.dismissLiveAlert(true);

    // Volume 0 suppresses tune.
    pomodoro.pomodoro.value = null;
    settings.volume = 0;
    const ev2 = makeEvent({ id: "vol-zero", startAt: BASE_SEC + 2 * 60 });
    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([ev2]) };
    expect(clock.activeLiveAlert.value?.event.id).toBe("vol-zero");
    expect(tuneMock).not.toHaveBeenCalled();
    clock.dismissLiveAlert(true);

    // Turning liveNotify on sends permission probe; if refused, flips back to false.
    notifyMock.mockResolvedValueOnce(false);
    settings.liveNotify = true;
    await nextTick();
    await Promise.resolve();
    expect(notifyMock).toHaveBeenCalledWith("开播提醒", expect.any(String));
    expect(settings.liveNotify).toBe(false);
  });

  it("pauses 25s auto-dismiss on hover and pads resumed remainder to at least 4 seconds", async () => {
    const ev = makeEvent({ id: "hover-test", startAt: BASE_SEC + 2 * 60 });
    const { clock } = await setup({ events: [ev] });
    expect(clock.activeLiveAlert.value?.event.id).toBe("hover-test");

    // Hover at 23s elapsed (only 2s left).
    await vi.advanceTimersByTimeAsync(23_000);
    clock.holdLiveAlert(true);

    // Stay hovered for 40s: bubble must remain open.
    await vi.advanceTimersByTimeAsync(40_000);
    expect(clock.activeLiveAlert.value?.event.id).toBe("hover-test");

    // Leave hover: remaining 2s is padded to 4s.
    clock.holdLiveAlert(false);
    await vi.advanceTimersByTimeAsync(3_900);
    expect(clock.activeLiveAlert.value?.event.id).toBe("hover-test");
    await vi.advanceTimersByTimeAsync(100);
    expect(clock.activeLiveAlert.value).toBeNull();
  });

  it("drops hidden/deleted events missing from snapshot and reschedules pending alerts when lead is shortened", async () => {
    const evHidden = makeEvent({ id: "vanish-me", startAt: BASE_SEC + 2 * 60 });
    const { settings, liveCalendar, windowVisible, clock } = await setup({ events: [evHidden] });
    expect(clock.activeLiveAlert.value?.event.id).toBe("vanish-me");

    // Server hides or deletes the event from the current window -> dismisses immediately.
    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([]) };
    expect(clock.activeLiveAlert.value).toBeNull();

    // Queue an event at 30-min lead while pet is hidden, then shorten lead to 5 min and show pet.
    windowVisible.value = false;
    settings.liveRemindMin = 30;
    const evLead = makeEvent({ id: "shorten-lead", startAt: BASE_SEC + 25 * 60, endAt: BASE_SEC + 85 * 60 });
    liveCalendar.value = { ...liveCalendar.value, snapshot: makeSnapshot([evLead]) };
    expect(clock.activeLiveAlert.value).toBeNull();

    await vi.advanceTimersByTimeAsync(MIN);
    settings.liveRemindMin = 5;
    windowVisible.value = true;
    // Must not pop 24 minutes early; should reschedule to 5 min before startAt (+19 min from now).
    expect(clock.activeLiveAlert.value).toBeNull();

    await vi.advanceTimersByTimeAsync(18 * MIN + 59_000);
    expect(clock.activeLiveAlert.value).toBeNull();
    await vi.advanceTimersByTimeAsync(1000);
    expect(clock.activeLiveAlert.value?.event.id).toBe("shorten-lead");
  });
});
