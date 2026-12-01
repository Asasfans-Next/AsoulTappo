import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { DEFAULT_CALENDAR_MEMBERS, type CalendarEventItem, type CalendarResponse } from "../calendar/types";
import { TERMS_VERSION } from "../legal";
import { APP_VERSION } from "../version";

const CACHE_KEY = "asoultappo.calendar.v1";
const BASE_NOW = new Date("2026-11-29T10:00:00Z").getTime();

function makeEvent(overrides: Partial<CalendarEventItem> = {}): CalendarEventItem {
  const startAt = Math.floor(BASE_NOW / 1000) + 1800;
  return {
    id: "ev-1",
    revision: 1,
    title: "嘉然晚间歌回",
    description: "",
    location: "",
    categories: ["直播"],
    label: null,
    kind: "live",
    status: "confirmed",
    memberIds: ["diana"],
    pinned: false,
    allDay: false,
    startAt,
    endAt: startAt + 7200,
    startDate: null,
    endDate: null,
    links: { live: "https://live.bilibili.com/22637261", original: null, replay: null },
    ...overrides,
  };
}

function makeResponse(overrides: Partial<CalendarResponse> = {}): CalendarResponse {
  return {
    version: "1",
    serverTime: Math.floor(Date.now() / 1000),
    timezone: "Asia/Shanghai",
    window: { from: "2026-11-22", until: "2026-12-30" },
    stale: false,
    members: { ...DEFAULT_CALENDAR_MEMBERS },
    events: [makeEvent()],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 304 ? null : JSON.stringify(body), { status, headers });
}

describe("liveCalendar store", () => {
  let stored: Map<string, string>;
  let win: EventTarget;
  let doc: EventTarget & { hidden: boolean };
  let fetchMock: ReturnType<typeof vi.fn>;
  let stops: (() => void)[] = [];

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW);
    stored = new Map();
    stored.set("asoultappo.settings.v1", JSON.stringify({ serverUrl: "http://127.0.0.1:8000" }));
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    });
    win = new EventTarget();
    doc = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("window", Object.assign(win, { location: { search: "" } }));
    vi.stubGlobal("document", doc);
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    stops.forEach((s) => s());
    stops = [];
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("hydrates cached snapshot and ETag from localStorage on startup", async () => {
    const cached = makeResponse({ version: "cached-1" });
    stored.set(CACHE_KEY, JSON.stringify({ snapshot: cached, etag: '"etag-1"', syncedAt: BASE_NOW - 20 * 60_000 }));
    const store = await import("./liveCalendar");
    expect(store.liveCalendar.value.snapshot?.version).toBe("cached-1");
    expect(store.liveCalendar.value.syncedAt).toBe(BASE_NOW - 20 * 60_000);

    fetchMock.mockResolvedValueOnce(jsonResponse(null, 304));
    const res = await store.loadLiveCalendar();
    expect(res?.version).toBe("cached-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init as RequestInit).headers).toMatchObject({
      "X-Client-Version": APP_VERSION,
      "If-None-Match": '"etag-1"',
    });
    expect(store.liveCalendar.value.syncedAt).toBe(BASE_NOW);
    expect(store.liveCalendar.value.error).toBe("");
    expect(store.liveCalendar.value.unsupported).toBe(false);
  });

  it("fetches 200, persists cache, prunes expired stars, respects 10-min freshness, and deduplicates concurrent loads", async () => {
    const store = await import("./liveCalendar");
    const { settings } = await import("./settings");
    const nowSec = Math.floor(BASE_NOW / 1000);
    settings.liveStarred = [
      { id: "expired-equal", endAt: nowSec },
      { id: "expired-old", endAt: nowSec - 60 },
      { id: "ev-1", endAt: nowSec - 3600 },
      { id: "still-active", endAt: nowSec + 3600 },
    ];

    let resolveFetch!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { resolveFetch = r; }));
    const p1 = store.loadLiveCalendar();
    const p2 = store.loadLiveCalendar();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const payload = makeResponse({ serverTime: nowSec });
    resolveFetch(jsonResponse(payload, 200, { ETag: '"v2"' }));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(payload);
    expect(r2).toEqual(payload);
    expect(store.liveCalendar.value).toMatchObject({
      snapshot: payload,
      syncedAt: BASE_NOW,
      clockOffsetMs: 0,
      loading: false,
      error: "",
      unsupported: false,
    });
    expect(settings.liveStarred).toEqual([
      { id: "ev-1", endAt: nowSec + 1800 + 7200 },
      { id: "still-active", endAt: nowSec + 3600 },
    ]);
    expect(JSON.parse(stored.get(CACHE_KEY)!)).toEqual({
      snapshot: payload,
      etag: '"v2"',
      syncedAt: BASE_NOW,
      clockOffsetMs: 0,
    });

    // Within 10 minutes without force: returns cached snapshot without calling fetch.
    vi.advanceTimersByTime(9 * 60_000);
    expect(await store.loadLiveCalendar()).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Custom from/until skips 10-min freshness and omits If-None-Match without clobbering default cache.
    const customPayload = makeResponse({
      version: "custom-window",
      window: { from: "2027-01-01", until: "2027-01-31" },
      events: [],
    });
    fetchMock.mockResolvedValueOnce(jsonResponse(customPayload, 200, { ETag: '"custom"' }));
    const custom = await store.loadLiveCalendar({ from: "2027-01-01", until: "2027-01-31" });
    expect(custom).toEqual(customPayload);
    const [customUrl, customInit] = fetchMock.mock.calls[1]!;
    expect(String(customUrl)).toBe("http://127.0.0.1:8000/api/calendar?from=2027-01-01&until=2027-01-31");
    expect((customInit as RequestInit).headers).not.toHaveProperty("If-None-Match");
    expect(store.liveCalendar.value.snapshot).toEqual(payload);

    // With force: refreshes and sends default ETag.
    fetchMock.mockResolvedValueOnce(jsonResponse(null, 304));
    await store.loadLiveCalendar({ force: true });
    expect((fetchMock.mock.calls[2]![1] as RequestInit).headers).toMatchObject({ "If-None-Match": '"v2"' });
  });

  it("handles 404 unsupported and preserves stale cached snapshot on 5xx or network error", async () => {
    const store = await import("./liveCalendar");
    const payload = makeResponse({ stale: false });
    fetchMock.mockResolvedValueOnce(jsonResponse(payload, 200, { ETag: '"e1"' }));
    await store.loadLiveCalendar();

    // 500 error: keep cached snapshot marked stale: true and set Chinese error text.
    fetchMock.mockResolvedValueOnce(new Response("err", { status: 503 }));
    const failed = await store.loadLiveCalendar({ force: true });
    expect(failed).toEqual({ ...payload, stale: true });
    expect(store.liveCalendar.value.snapshot?.stale).toBe(true);
    expect(store.liveCalendar.value.error).toBe("日程同步失败");

    // Subsequent 304 recovers error and restores non-stale flag.
    fetchMock.mockResolvedValueOnce(jsonResponse(null, 304));
    await store.loadLiveCalendar({ force: true });
    expect(store.liveCalendar.value.snapshot?.stale).toBe(false);
    expect(store.liveCalendar.value.error).toBe("");

    // Network rejection marks cached snapshot stale again.
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    await store.loadLiveCalendar({ force: true });
    expect(store.liveCalendar.value.snapshot?.stale).toBe(true);
    expect(store.liveCalendar.value.error).toBe("日程同步失败");

    // 404 clears snapshot and marks unsupported.
    fetchMock.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    expect(await store.loadLiveCalendar({ force: true })).toBeNull();
    expect(store.liveCalendar.value).toMatchObject({ snapshot: null, unsupported: true, error: "" });
    expect(store.noCalendar.value).toBe(true);
    expect(stored.has(CACHE_KEY)).toBe(false);
  });

  it("syncs after consent, refreshes on 15-min interval, online, visibilitychange > 10m, and resets on serverUrl switch", async () => {
    const store = await import("./liveCalendar");
    const { settings } = await import("./settings");
    fetchMock.mockImplementation(async () => jsonResponse(makeResponse({ serverTime: Math.floor(Date.now() / 1000) }), 200, { ETag: '"t1"' }));

    stops.push(store.startLiveCalendarSync());
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(fetchMock).not.toHaveBeenCalled();

    // Agree to terms -> immediate fetch.
    settings.termsAgreed = TERMS_VERSION;
    settings.statementSeen = APP_VERSION;
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 15-minute periodic refresh.
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Browser online event triggers refresh.
    win.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Visibility change < 10 min does not fetch; >= 10 min fetches.
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(6 * 60_000);
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Switching serverUrl clears old cache/etag and refetches immediately without old If-None-Match.
    settings.serverUrl = "http://127.0.0.1:9001";
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    const [url, init] = fetchMock.mock.calls[4]!;
    expect(String(url)).toBe("http://127.0.0.1:9001/api/calendar");
    expect((init as RequestInit).headers).not.toHaveProperty("If-None-Match");
  });

  it("counts active live streams and toggles stars/follows", async () => {
    const store = await import("./liveCalendar");
    const nowSec = Math.floor(BASE_NOW / 1000);
    const evLive = makeEvent({ id: "live-now", startAt: nowSec - 600, endAt: nowSec + 600 });
    const evCancelled = makeEvent({ id: "live-cancel", status: "cancelled", startAt: nowSec - 600, endAt: nowSec + 600 });
    const evOther = makeEvent({ id: "other-now", kind: "other", startAt: nowSec - 600, endAt: nowSec + 600 });
    store.liveCalendar.value = {
      snapshot: makeResponse({ events: [evLive, evCancelled, evOther] }),
      syncedAt: BASE_NOW,
      loading: false,
      error: "",
      unsupported: false,
    };
    expect(store.activeLiveCount(nowSec)).toBe(1);
    expect(store.isEventFollowed(evLive)).toBe(false);
    expect(store.toggleMemberFollow("diana")).toBe(true);
    expect(store.isEventFollowed(evLive)).toBe(true);
    expect(store.toggleMemberFollow("diana")).toBe(false);
    expect(store.toggleEventStar(evLive)).toBe(true);
    expect(store.isEventFollowed(evLive)).toBe(true);
    expect(store.toggleEventStar(evLive)).toBe(false);
    expect(store.isEventFollowed(evLive)).toBe(false);
  });

  it("preserves server clock offset across 304 responses and clears loading in mirror window", async () => {
    const store = await import("./liveCalendar");
    const clock = await import("./liveCalendarClock");
    const nowSec = Math.floor(BASE_NOW / 1000);
    fetchMock.mockResolvedValueOnce(jsonResponse(makeResponse({ serverTime: nowSec }), 200, { ETag: '"e-clock"' }));
    await store.loadLiveCalendar();
    expect(clock.liveServerNowMs()).toBe(BASE_NOW);

    vi.advanceTimersByTime(15 * 60_000);
    fetchMock.mockResolvedValueOnce(jsonResponse(null, 304));
    await store.loadLiveCalendar({ force: true });
    expect(store.liveCalendar.value.syncedAt).toBe(BASE_NOW + 15 * 60_000);
    expect(clock.liveServerNowMs() - BASE_NOW).toBe(15 * 60_000);

    vi.resetModules();
    vi.doMock("../composables/tauri", async () => {
      const actual = await vi.importActual<typeof import("../composables/tauri")>("../composables/tauri");
      return { ...actual, isMirrorWindow: true };
    });
    const mirrorPayload = makeResponse({ version: "mirror-cached" });
    vi.doMock("../desktop/transport", () => ({
      requestDesktop: vi.fn(async () => mirrorPayload),
    }));
    const mirrorStore = await import("./liveCalendar");
    const res = await mirrorStore.loadLiveCalendar();
    expect(res).toEqual(mirrorPayload);
    expect(mirrorStore.liveCalendar.value.loading).toBe(false);
    expect(mirrorStore.liveCalendar.value.snapshot).toEqual(mirrorPayload);
  });
});
