import { ref, watch } from "vue";
import { STANDALONE } from "../edition";
import { isMirrorWindow, notify } from "../composables/tauri";
import { requestDesktop } from "../desktop/transport";
import { pomodoroTune } from "../audio/sfx";
import { DEFAULT_CALENDAR_MEMBERS, type CalendarEventItem, type LiveAlert } from "../calendar/types";
import { liveTitle } from "../calendar/title";
import { windowVisible } from "./activity";
import { isEventFollowed, liveCalendar } from "./liveCalendar";
import { focusing } from "./pomodoro";
import { settings } from "./settings";

const FIRED_KEY = "asoultappo.calendar.fired.v1";
const FIRED_TTL_MS = 7 * 24 * 60 * 60_000;
const FIRED_MAX = 200;
const CLOCK_SKEW_DEADBAND_MS = 60_000;
const CATCHUP_WINDOW_SEC = 1800;
const MAX_DELAY_MS = 30 * 60_000;
const ALERT_DURATION_MS = 25_000;
const RESUME_MIN_MS = 4_000;

interface FiredRecord {
  key: string;
  at: number;
}

export const activeLiveAlert = ref<LiveAlert | null>(null);

let running = false;
let awayCheck: () => boolean = () => false;
let firedMap = new Map<string, number>();
let pendingAlerts: CalendarEventItem[] = [];
let scheduleTimer: ReturnType<typeof setTimeout> | undefined;
let dismissTimer: ReturnType<typeof setTimeout> | undefined;
let alertHeld = false;
let remainingMs = 0;
let dismissDeadlineAt = 0;

function getStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try {
    const s = globalThis.localStorage;
    return s && typeof s.getItem === "function" && typeof s.setItem === "function" ? s : undefined;
  } catch {
    return undefined;
  }
}

function eventKey(ev: Pick<CalendarEventItem, "id" | "startAt">): string {
  return `${ev.id}|${ev.startAt}`;
}

function eventDeadlineMs(ev: Pick<CalendarEventItem, "startAt" | "endAt">): number {
  return Math.min(ev.endAt! * 1000, (ev.startAt! + CATCHUP_WINDOW_SEC) * 1000);
}

/** Current server-aligned epoch time in ms (ignores clock offsets smaller than 60s to reduce jitter). */
export function liveServerNowMs(localNow = Date.now()): number {
  const { snapshot, syncedAt, clockOffsetMs } = liveCalendar.value;
  if (!snapshot) return localNow;
  const rawOffset = typeof clockOffsetMs === "number" && Number.isFinite(clockOffsetMs)
    ? clockOffsetMs
    : (syncedAt > 0 ? snapshot.serverTime * 1000 - syncedAt : 0);
  const offset = Math.abs(rawOffset) < CLOCK_SKEW_DEADBAND_MS ? 0 : rawOffset;
  return localNow + offset;
}

function pruneFiredEntries(map: Map<string, number>, nowMs: number): FiredRecord[] {
  const fresh: FiredRecord[] = [];
  for (const [key, at] of map) {
    if (nowMs - at < FIRED_TTL_MS) fresh.push({ key, at });
  }
  fresh.sort((a, b) => a.at - b.at);
  const trimmed = fresh.slice(-FIRED_MAX);
  map.clear();
  for (const item of trimmed) map.set(item.key, item.at);
  return trimmed;
}

function loadFired(nowMs: number): Map<string, number> {
  const map = new Map<string, number>();
  try {
    const raw = getStorage()?.getItem(FIRED_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const { key, at } = item as { key?: unknown; at?: unknown };
      if (typeof key !== "string" || !key || typeof at !== "number" || !Number.isFinite(at)) continue;
      if (nowMs - at < FIRED_TTL_MS) {
        const prev = map.get(key);
        if (prev === undefined || at > prev) map.set(key, at);
      }
    }
    pruneFiredEntries(map, nowMs);
  } catch {
    /* corrupted storage -> start empty */
  }
  return map;
}

function saveFired(nowMs: number): void {
  const records = pruneFiredEntries(firedMap, nowMs);
  try {
    getStorage()?.setItem(FIRED_KEY, JSON.stringify(records));
  } catch {
    /* storage unavailable */
  }
}

function markFired(key: string, nowMs: number): void {
  firedMap.set(key, nowMs);
  saveFired(nowMs);
}

function formatNotifyBody(ev: CalendarEventItem, nowMs: number): string {
  const members = liveCalendar.value.snapshot?.members ?? DEFAULT_CALENDAR_MEMBERS;
  const names = ev.memberIds.map((id) => members[id]?.name).filter((n): n is string => !!n);
  const who = ev.memberIds.includes("asoul") || ev.memberIds.length >= 5
    ? "A-SOUL 团播"
    : names.join(" / ");
  const leftMs = ev.startAt! * 1000 - nowMs;
  const timing = leftMs <= 0 ? "已开播" : `还有 ${Math.max(1, Math.ceil(leftMs / 60_000))} 分钟`;
  const title = liveTitle(ev.title, ev.label);
  return who ? `${who} · ${title}（${timing}）` : `${title}（${timing}）`;
}

function clearDismissTimer(): void {
  if (dismissTimer !== undefined) {
    clearTimeout(dismissTimer);
    dismissTimer = undefined;
  }
}

function clearScheduleTimer(): void {
  if (scheduleTimer !== undefined) {
    clearTimeout(scheduleTimer);
    scheduleTimer = undefined;
  }
}

function scheduleDismiss(ms: number): void {
  clearDismissTimer();
  dismissDeadlineAt = Date.now() + ms;
  dismissTimer = setTimeout(() => {
    dismissTimer = undefined;
    dismissLiveAlert(true);
  }, ms);
}

function clearActiveAlert(): void {
  clearDismissTimer();
  alertHeld = false;
  remainingMs = 0;
  dismissDeadlineAt = 0;
  activeLiveAlert.value = null;
}

function isEligibleCandidate(ev: CalendarEventItem): boolean {
  return (
    ev.kind === "live" &&
    ev.status !== "cancelled" &&
    !ev.allDay &&
    ev.startAt != null &&
    ev.endAt != null &&
    isEventFollowed(ev, settings)
  );
}

function presentAlert(ev: CalendarEventItem, nowMs: number): void {
  alertHeld = false;
  remainingMs = ALERT_DURATION_MS;
  activeLiveAlert.value = {
    event: ev,
    firedAt: nowMs,
    expiresAt: nowMs + ALERT_DURATION_MS,
  };
  scheduleDismiss(ALERT_DURATION_MS);
  if (settings.liveSound && settings.volume > 0 && !focusing.value && windowVisible.value) {
    pomodoroTune("rest");
  }
}

function parseWindowBoundSec(dateStr: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const ms = Date.parse(`${dateStr}T00:00:00+08:00`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function isCoveredByWindow(ev: CalendarEventItem, window: { from: string; until: string }): boolean {
  const fromSec = parseWindowBoundSec(window.from);
  const untilSec = parseWindowBoundSec(window.until);
  if (fromSec == null || untilSec == null || ev.startAt == null) return false;
  const endSec = ev.endAt ?? ev.startAt;
  return endSec > fromSec && ev.startAt < untilSec;
}

function resolveCurrentEvent(ev: CalendarEventItem): CalendarEventItem | null {
  const snapshot = liveCalendar.value.snapshot;
  if (!snapshot) return isEligibleCandidate(ev) ? ev : null;
  const latest = snapshot.events.find((item) => item.id === ev.id);
  if (!latest) {
    if (isCoveredByWindow(ev, snapshot.window)) return null;
    return isEligibleCandidate(ev) ? ev : null;
  }
  if (latest.startAt !== ev.startAt) return null;
  return isEligibleCandidate(latest) ? latest : null;
}

function flushPending(): void {
  if (!running || !settings.liveRemind || !windowVisible.value || awayCheck() || activeLiveAlert.value) return;
  if (!pendingAlerts.length) return;
  const nowMs = liveServerNowMs();
  const leadMs = settings.liveRemindMin * 60_000;
  let unmark = false;
  while (pendingAlerts.length) {
    const next = pendingAlerts.shift()!;
    const current = resolveCurrentEvent(next);
    if (!current) continue;
    if (nowMs >= eventDeadlineMs(current)) continue;
    if (nowMs < current.startAt! * 1000 - leadMs) {
      if (firedMap.delete(eventKey(current))) unmark = true;
      continue;
    }
    if (unmark) saveFired(nowMs);
    presentAlert(current, nowMs);
    return;
  }
  if (unmark) {
    saveFired(nowMs);
    evaluate();
  }
}

function validateActiveAndPending(): void {
  if (!settings.liveRemind) {
    pendingAlerts = [];
    if (activeLiveAlert.value) clearActiveAlert();
    return;
  }
  const active = activeLiveAlert.value;
  if (active) {
    const current = resolveCurrentEvent(active.event);
    if (!current) {
      clearActiveAlert();
    } else if (current !== active.event) {
      activeLiveAlert.value = { ...active, event: current };
    }
  }
  if (pendingAlerts.length) {
    const nowMs = liveServerNowMs();
    const leadMs = settings.liveRemindMin * 60_000;
    let unmark = false;
    pendingAlerts = pendingAlerts.filter((ev) => {
      const current = resolveCurrentEvent(ev);
      if (!current || nowMs >= eventDeadlineMs(current)) return false;
      if (nowMs < current.startAt! * 1000 - leadMs) {
        if (firedMap.delete(eventKey(current))) unmark = true;
        return false;
      }
      return true;
    });
    if (unmark) saveFired(nowMs);
  }
}

function evaluate(): void {
  if (!running) return;
  clearScheduleTimer();
  validateActiveAndPending();

  if (!settings.liveRemind) return;

  const events = liveCalendar.value.snapshot?.events;
  if (!events?.length) {
    flushPending();
    return;
  }

  const nowMs = liveServerNowMs();
  const candidates = events
    .filter(isEligibleCandidate)
    .sort((a, b) => (a.startAt! - b.startAt!) || a.id.localeCompare(b.id));

  let nextFireAtMs = Infinity;
  const leadMs = settings.liveRemindMin * 60_000;

  for (const ev of candidates) {
    const deadlineMs = eventDeadlineMs(ev);
    if (nowMs >= deadlineMs) continue;
    const key = eventKey(ev);
    if (firedMap.has(key)) continue;

    const fireAtMs = ev.startAt! * 1000 - leadMs;
    if (fireAtMs <= nowMs) {
      markFired(key, nowMs);
      if (settings.liveNotify) {
        void notify("开播提醒", formatNotifyBody(ev, nowMs));
      }
      if (!windowVisible.value || awayCheck()) {
        if (!pendingAlerts.some((item) => eventKey(item) === key)) {
          pendingAlerts.push(ev);
        }
      } else if (!activeLiveAlert.value) {
        presentAlert(ev, nowMs);
      } else if (!pendingAlerts.some((item) => eventKey(item) === key)) {
        pendingAlerts.push(ev);
      }
    } else if (fireAtMs < nextFireAtMs) {
      nextFireAtMs = fireAtMs;
    }
  }

  flushPending();

  if (nextFireAtMs < Infinity) {
    const delay = Math.min(Math.max(0, nextFireAtMs - nowMs), MAX_DELAY_MS);
    scheduleTimer = setTimeout(() => {
      scheduleTimer = undefined;
      evaluate();
    }, delay);
  }
}

export function dismissLiveAlert(ack = true): void {
  if (isMirrorWindow) {
    activeLiveAlert.value = null;
    void requestDesktop("dismissLiveAlert", ack);
    return;
  }
  const current = activeLiveAlert.value;
  if (ack && current && current.event.startAt != null) {
    const key = eventKey(current.event);
    if (!firedMap.has(key)) markFired(key, liveServerNowMs());
  }
  clearActiveAlert();
  flushPending();
}

export function holdLiveAlert(paused: boolean): void {
  if (!activeLiveAlert.value) {
    alertHeld = false;
    return;
  }
  if (paused) {
    if (alertHeld) return;
    alertHeld = true;
    remainingMs = Math.max(0, dismissDeadlineAt - Date.now());
    clearDismissTimer();
    return;
  }
  if (!alertHeld) return;
  alertHeld = false;
  const resumeMs = Math.max(RESUME_MIN_MS, remainingMs);
  activeLiveAlert.value = {
    ...activeLiveAlert.value,
    expiresAt: liveServerNowMs() + resumeMs,
  };
  scheduleDismiss(resumeMs);
}

export function noteLiveCalendarInput(): void {
  if (!running || !pendingAlerts.length) return;
  flushPending();
}

export function startLiveCalendarClock(opts?: { isAway?: () => boolean }): () => void {
  if (STANDALONE || isMirrorWindow) return () => {};

  clearScheduleTimer();
  clearDismissTimer();
  running = true;
  awayCheck = opts?.isAway ?? (() => false);
  pendingAlerts = [];
  alertHeld = false;
  remainingMs = 0;
  dismissDeadlineAt = 0;
  firedMap = loadFired(liveServerNowMs());

  const stopSchedule = watch(
    () => [
      liveCalendar.value.snapshot,
      liveCalendar.value.syncedAt,
      liveCalendar.value.clockOffsetMs,
      settings.liveRemind,
      settings.liveRemindMin,
      settings.liveFollowMembers,
      settings.liveStarred,
      windowVisible.value,
    ],
    () => evaluate(),
    { deep: true, immediate: true, flush: "sync" },
  );

  const stopNotify = watch(
    () => settings.liveNotify,
    (on, was) => {
      if (on && was === false) {
        void notify("开播提醒", "关注的直播快开播时会在这里提醒").then((ok) => {
          if (!ok && running) settings.liveNotify = false;
        });
      }
    },
  );

  return () => {
    running = false;
    stopSchedule();
    stopNotify();
    clearScheduleTimer();
    clearActiveAlert();
    pendingAlerts = [];
    awayCheck = () => false;
  };
}
