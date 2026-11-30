import { computed, ref } from "vue";
import { STANDALONE } from "../edition";
import { settings, type Settings } from "./settings";
import type { CalendarEventItem, CalendarResponse, LiveCalendarState } from "../calendar/types";

export const liveCalendar = ref<LiveCalendarState>({
  snapshot: null,
  syncedAt: 0,
  loading: false,
  error: "",
  unsupported: false,
});

export const noCalendar = computed(() => STANDALONE || liveCalendar.value.unsupported);

export async function loadLiveCalendar(_opts?: { force?: boolean; from?: string; until?: string }): Promise<CalendarResponse | null> {
  if (STANDALONE) return null;
  return liveCalendar.value.snapshot;
}

export function startLiveCalendarSync(): () => void {
  return () => {};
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
