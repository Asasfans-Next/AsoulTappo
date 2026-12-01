import { computed, ref, toRaw, watch } from "vue";
import { STANDALONE, serverFetch } from "../edition";
import { isMirrorWindow } from "../composables/tauri";
import { requestDesktop } from "../desktop/transport";
import { agreed } from "../legal/consent";
import { APP_VERSION } from "../version";
import { settings, type Settings } from "./settings";
import type { CalendarEventItem, CalendarResponse, LiveCalendarState } from "../calendar/types";

const CACHE_KEY = "asoultappo.calendar.v1";
const FRESH_MS = 10 * 60_000;
const SYNC_INTERVAL_MS = 15 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

interface CalendarCache {
  snapshot: CalendarResponse;
  etag: string;
  syncedAt: number;
  clockOffsetMs?: number;
}

function getStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined {
  try {
    const s = globalThis.localStorage;
    return s && typeof s.getItem === "function" && typeof s.setItem === "function" ? s : undefined;
  } catch {
    return undefined;
  }
}

function isCalendarResponse(v: unknown): v is CalendarResponse {
  if (!v || typeof v !== "object") return false;
  const o = v as Partial<CalendarResponse>;
  return typeof o.serverTime === "number" && Number.isFinite(o.serverTime) && Array.isArray(o.events);
}

function readCache(): CalendarCache | null {
  try {
    const raw = getStorage()?.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CalendarCache>;
    if (!parsed || typeof parsed !== "object" || !isCalendarResponse(parsed.snapshot)) return null;
    const etag = typeof parsed.etag === "string" ? parsed.etag : "";
    const syncedAt = typeof parsed.syncedAt === "number" && Number.isFinite(parsed.syncedAt) && parsed.syncedAt >= 0
      ? parsed.syncedAt
      : 0;
    const clockOffsetMs = typeof parsed.clockOffsetMs === "number" && Number.isFinite(parsed.clockOffsetMs)
      ? parsed.clockOffsetMs
      : (syncedAt > 0 ? parsed.snapshot.serverTime * 1000 - syncedAt : undefined);
    return { snapshot: parsed.snapshot, etag, syncedAt, ...(clockOffsetMs !== undefined ? { clockOffsetMs } : {}) };
  } catch {
    return null;
  }
}

function writeCache(cache: CalendarCache): void {
  try {
    getStorage()?.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* storage unavailable */
  }
}

function removeCache(): void {
  try {
    getStorage()?.removeItem?.(CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
}

const initialCache = !STANDALONE && !isMirrorWindow ? readCache() : null;
let cachedEtag = initialCache?.etag ?? "";
let serverStale = Boolean(initialCache?.snapshot.stale);
let requestGen = 0;
const inFlight = new Map<string, Promise<CalendarResponse | null>>();

export const liveCalendar = ref<LiveCalendarState>({
  snapshot: initialCache?.snapshot ?? null,
  syncedAt: initialCache?.syncedAt ?? 0,
  ...(initialCache?.clockOffsetMs !== undefined ? { clockOffsetMs: initialCache.clockOffsetMs } : {}),
  loading: false,
  error: "",
  unsupported: false,
});

export const noCalendar = computed(() => STANDALONE || liveCalendar.value.unsupported);

function readHeader(headers: Headers | undefined, name: string): string {
  if (!headers || typeof headers.get !== "function") return "";
  return headers.get(name) ?? headers.get(name.toLowerCase()) ?? "";
}

function syncAndPruneStars(events: CalendarEventItem[], serverTime: number): void {
  if (!settings.liveStarred.length) return;
  const latestEndById = new Map<string, number>();
  for (const ev of events) {
    const endAt = ev.endAt ?? (ev.startAt != null ? ev.startAt + 7200 : null);
    if (endAt != null) latestEndById.set(ev.id, endAt);
  }
  const hasTime = Number.isFinite(serverTime);
  let changed = false;
  const kept: typeof settings.liveStarred = [];
  for (const item of settings.liveStarred) {
    const endAt = latestEndById.get(item.id) ?? item.endAt;
    if (hasTime && endAt <= serverTime) {
      changed = true;
      continue;
    }
    if (endAt !== item.endAt) {
      changed = true;
      kept.push({ id: item.id, endAt });
    } else {
      kept.push(item);
    }
  }
  if (changed) {
    settings.liveStarred = kept;
  }
}

function clearCalendarCache(): void {
  requestGen += 1;
  inFlight.clear();
  cachedEtag = "";
  serverStale = false;
  removeCache();
  liveCalendar.value = {
    snapshot: null,
    syncedAt: 0,
    loading: false,
    error: "",
    unsupported: false,
  };
}

export async function loadLiveCalendar(opts?: { force?: boolean; from?: string; until?: string }): Promise<CalendarResponse | null> {
  if (STANDALONE) return null;
  const hasCustomWindow = Boolean(opts?.from || opts?.until);

  if (isMirrorWindow) {
    if (hasCustomWindow) {
      try {
        return await requestDesktop<CalendarResponse | null>("loadCalendar", opts ?? null);
      } catch {
        return null;
      }
    }
    const pendingState: LiveCalendarState = { ...liveCalendar.value, loading: true };
    liveCalendar.value = pendingState;
    try {
      const res = await requestDesktop<CalendarResponse | null>("loadCalendar", opts ?? null);
      if (toRaw(liveCalendar.value) === pendingState) {
        if (res) {
          const now = Date.now();
          const syncedAt = liveCalendar.value.syncedAt || now;
          const clockOffsetMs = liveCalendar.value.clockOffsetMs ?? (res.serverTime * 1000 - now);
          liveCalendar.value = {
            ...liveCalendar.value,
            snapshot: res,
            syncedAt,
            clockOffsetMs,
            loading: false,
            error: res.stale ? liveCalendar.value.error : "",
            unsupported: false,
          };
        } else {
          liveCalendar.value = { ...liveCalendar.value, loading: false };
        }
      }
      return res;
    } catch {
      liveCalendar.value = { ...liveCalendar.value, loading: false, error: "日程同步失败" };
      return liveCalendar.value.snapshot;
    }
  }

  const flightKey = `${opts?.from ?? ""}|${opts?.until ?? ""}`;
  const existing = inFlight.get(flightKey);
  if (existing) return existing;

  if (!opts?.force && !hasCustomWindow && liveCalendar.value.snapshot && Date.now() - liveCalendar.value.syncedAt < FRESH_MS) {
    return liveCalendar.value.snapshot;
  }

  const base = settings.serverUrl.replace(/\/+$/, "");
  if (!base) return hasCustomWindow ? null : liveCalendar.value.snapshot;

  const params = new URLSearchParams();
  if (opts?.from) params.set("from", opts.from);
  if (opts?.until) params.set("until", opts.until);
  const qs = params.toString();
  const url = `${base}/api/calendar${qs ? `?${qs}` : ""}`;

  const headers: Record<string, string> = { "X-Client-Version": APP_VERSION };
  if (!hasCustomWindow && cachedEtag) {
    headers["If-None-Match"] = cachedEtag;
  }

  const gen = requestGen;
  if (!hasCustomWindow) {
    liveCalendar.value = { ...liveCalendar.value, loading: true };
  }

  const task = (async (): Promise<CalendarResponse | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await serverFetch(url, { method: "GET", headers, signal: controller.signal });
      if (gen !== requestGen) return liveCalendar.value.snapshot;

      if (res.status === 304) {
        const now = Date.now();
        const nextEtag = readHeader(res.headers, "ETag");
        if (nextEtag) cachedEtag = nextEtag;
        const prev = liveCalendar.value.snapshot;
        const clockOffsetMs = liveCalendar.value.clockOffsetMs;
        const nextSnapshot = prev && prev.stale !== serverStale ? { ...prev, stale: serverStale } : prev;
        liveCalendar.value = {
          snapshot: nextSnapshot,
          syncedAt: now,
          ...(clockOffsetMs !== undefined ? { clockOffsetMs } : {}),
          loading: false,
          error: "",
          unsupported: false,
        };
        if (nextSnapshot) {
          writeCache({
            snapshot: nextSnapshot,
            etag: cachedEtag,
            syncedAt: now,
            ...(clockOffsetMs !== undefined ? { clockOffsetMs } : {}),
          });
        }
        return nextSnapshot;
      }

      if (res.status === 404) {
        if (!hasCustomWindow) {
          cachedEtag = "";
          serverStale = false;
          removeCache();
          liveCalendar.value = {
            snapshot: null,
            syncedAt: 0,
            loading: false,
            error: "",
            unsupported: true,
          };
        } else {
          liveCalendar.value = {
            ...liveCalendar.value,
            snapshot: null,
            error: "",
            unsupported: true,
          };
        }
        return null;
      }

      if (res.status === 200) {
        const data = (await res.json()) as CalendarResponse;
        if (gen !== requestGen) return liveCalendar.value.snapshot;
        if (!hasCustomWindow) {
          const now = Date.now();
          const clockOffsetMs = data.serverTime * 1000 - now;
          cachedEtag = readHeader(res.headers, "ETag");
          serverStale = Boolean(data.stale);
          liveCalendar.value = {
            snapshot: data,
            syncedAt: now,
            clockOffsetMs,
            loading: false,
            error: "",
            unsupported: false,
          };
          writeCache({ snapshot: data, etag: cachedEtag, syncedAt: now, clockOffsetMs });
          syncAndPruneStars(data.events, data.serverTime);
        } else {
          if (liveCalendar.value.unsupported) {
            liveCalendar.value = { ...liveCalendar.value, unsupported: false };
          }
          syncAndPruneStars(data.events, data.serverTime);
        }
        return data;
      }

      if (!hasCustomWindow) {
        const prev = liveCalendar.value.snapshot;
        const nextSnapshot = prev ? { ...prev, stale: true } : null;
        liveCalendar.value = {
          ...liveCalendar.value,
          snapshot: nextSnapshot,
          loading: false,
          error: "日程同步失败",
        };
        return nextSnapshot;
      }
      return null;
    } catch {
      if (gen !== requestGen) return liveCalendar.value.snapshot;
      if (!hasCustomWindow) {
        const prev = liveCalendar.value.snapshot;
        const nextSnapshot = prev ? { ...prev, stale: true } : null;
        liveCalendar.value = {
          ...liveCalendar.value,
          snapshot: nextSnapshot,
          loading: false,
          error: "日程同步失败",
        };
        return nextSnapshot;
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    if (inFlight.get(flightKey) === task) inFlight.delete(flightKey);
  });

  inFlight.set(flightKey, task);
  return task;
}

export function startLiveCalendarSync(): () => void {
  if (STANDALONE || isMirrorWindow) return () => {};

  let timer: ReturnType<typeof setInterval> | undefined;
  const clearTimer = () => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  const stopWatch = watch(
    () => [agreed.value, settings.serverUrl] as const,
    ([isAgreed, serverUrl], prev) => {
      const serverChanged = prev !== undefined && serverUrl !== prev[1];
      if (serverChanged) clearCalendarCache();
      clearTimer();
      if (!isAgreed) return;
      timer = setInterval(() => {
        if (agreed.value) void loadLiveCalendar({ force: true });
      }, SYNC_INTERVAL_MS);
      void loadLiveCalendar({ force: true });
    },
    { immediate: true },
  );

  const onOnline = () => {
    if (agreed.value) void loadLiveCalendar({ force: true });
  };
  const onVisibility = () => {
    if (typeof document !== "undefined" && document.hidden) return;
    if (agreed.value && Date.now() - liveCalendar.value.syncedAt >= FRESH_MS) {
      void loadLiveCalendar({ force: true });
    }
  };

  const hasWindow = typeof window !== "undefined" && typeof window.addEventListener === "function";
  const hasDocument = typeof document !== "undefined" && typeof document.addEventListener === "function";
  if (hasWindow) window.addEventListener("online", onOnline);
  if (hasDocument) document.addEventListener("visibilitychange", onVisibility);

  return () => {
    clearTimer();
    stopWatch();
    if (hasWindow) window.removeEventListener("online", onOnline);
    if (hasDocument) document.removeEventListener("visibilitychange", onVisibility);
  };
}

export function isEventStarred(eventId: string, s: Pick<Settings, "liveStarred"> = settings): boolean {
  return s.liveStarred.some((item) => item.id === eventId);
}

export function isEventFollowed(
  event: Pick<CalendarEventItem, "id" | "memberIds">,
  s: Pick<Settings, "liveFollowMembers" | "liveStarred"> = settings,
): boolean {
  if (isEventStarred(event.id, s)) return true;
  if (!s.liveFollowMembers.length || !event.memberIds.length) return false;
  return event.memberIds.some((id) => s.liveFollowMembers.includes(id));
}

export function toggleEventStar(event: Pick<CalendarEventItem, "id" | "endAt" | "startAt">): boolean {
  const exists = isEventStarred(event.id);
  if (exists) {
    settings.liveStarred = settings.liveStarred.filter((item) => item.id !== event.id);
    return false;
  }
  const endAt = event.endAt ?? (event.startAt != null ? event.startAt + 7200 : Math.floor(Date.now() / 1000) + 86400);
  settings.liveStarred = [...settings.liveStarred.filter((item) => item.id !== event.id), { id: event.id, endAt }].slice(-100);
  return true;
}

export function toggleMemberFollow(memberId: string): boolean {
  const exists = settings.liveFollowMembers.includes(memberId);
  if (exists) {
    settings.liveFollowMembers = settings.liveFollowMembers.filter((id) => id !== memberId);
    return false;
  }
  settings.liveFollowMembers = [...settings.liveFollowMembers, memberId];
  return true;
}

export function activeLiveCount(nowSec: number = Math.floor(Date.now() / 1000)): number {
  const events = liveCalendar.value.snapshot?.events;
  if (!events?.length) return 0;
  return events.filter((ev) =>
    ev.kind === "live" &&
    ev.status !== "cancelled" &&
    !ev.allDay &&
    ev.startAt != null &&
    ev.endAt != null &&
    ev.startAt <= nowSec &&
    nowSec < ev.endAt,
  ).length;
}
