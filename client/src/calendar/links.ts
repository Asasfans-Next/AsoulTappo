import { toScheduleDateKey } from "./time";
import { DEFAULT_CALENDAR_MEMBERS, type CalendarEventItem, type CalendarMember } from "./types";

export const ALLOWED_LIVE_HOSTS = [
  "live.bilibili.com",
  "t.bilibili.com",
  "www.bilibili.com",
  "m.bilibili.com",
  "bilibili.com",
  "space.bilibili.com",
  "search.bilibili.com",
  "b23.tv",
  // The calendar's source, where its broadcasts are reacted to.
  "asoul.love",
] as const;

const ALLOWED_HOST_SET = new Set<string>(ALLOWED_LIVE_HOSTS);

/** Validates whether an external calendar/live URL is safe to open on desktop. */
export function isAllowedLiveUrl(raw: string): boolean {
  if (!raw || /[\u0000-\u001f\u007f-\u009f]/.test(raw)) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:") return false;
    if (u.username || u.password || u.port) return false;
    return ALLOWED_HOST_SET.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** asoul.love's calendar on the day a broadcast starts (Beijing time), where it is reacted to. */
export function asoulLoveDayUrl(event: Pick<CalendarEventItem, "startAt" | "startDate">): string | null {
  const day = event.startAt != null ? toScheduleDateKey(event.startAt, "beijing") : event.startDate;
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? `https://asoul.love/calendar/${day}` : null;
}

/** Normalizes live.bilibili.com/<id> or /h5/<id> to canonical desktop https://live.bilibili.com/<id>. */
export function normalizeBiliLiveRoomUrl(raw: string | null | undefined): string | null {
  if (!raw || !isAllowedLiveUrl(raw)) return null;
  try {
    const u = new URL(raw.trim());
    if (u.hostname.toLowerCase() !== "live.bilibili.com") return null;
    const m = /^\/(?:h5\/)?(\d+)\/?$/.exec(u.pathname);
    return m ? `https://live.bilibili.com/${m[1]}` : null;
  } catch {
    return null;
  }
}

/** Resolves the server-authoritative primary live room URL for an event, respecting admin overrides (links.live = null). */
export function primaryLiveUrl(
  event: CalendarEventItem,
  _members: Readonly<Record<string, CalendarMember>> = DEFAULT_CALENDAR_MEMBERS,
): string | null {
  if (!event.links.live) return null;
  return (
    normalizeBiliLiveRoomUrl(event.links.live) ??
    (isAllowedLiveUrl(event.links.live) ? event.links.live.trim() : null)
  );
}

/** Resolves per-member live room links in event.memberIds order for live events. */
export function memberLiveRoomsOf(
  event: Pick<CalendarEventItem, "kind" | "memberIds">,
  members: Readonly<Record<string, CalendarMember>> = DEFAULT_CALENDAR_MEMBERS,
): { memberId: string; name: string; url: string }[] {
  if (event.kind !== "live" || !event.memberIds.length) return [];
  const seen = new Set<string>();
  const rooms: { memberId: string; name: string; url: string }[] = [];
  for (const memberId of event.memberIds) {
    if (seen.has(memberId)) continue;
    seen.add(memberId);
    const member = members[memberId];
    if (!member?.roomId || !/^\d+$/.test(member.roomId)) continue;
    rooms.push({
      memberId,
      name: member.name,
      url: `https://live.bilibili.com/${member.roomId}`,
    });
  }
  return rooms;
}

/** Builds desktop Bilibili replay search URL for ended live streams, matching Asasfans desktop rules. */
export function buildReplaySearchUrl(
  event: Pick<CalendarEventItem, "kind" | "startAt" | "memberIds">,
  members: Readonly<Record<string, Pick<CalendarMember, "name" | "characterId">>> = DEFAULT_CALENDAR_MEMBERS,
  nowSec: number = Math.floor(Date.now() / 1000),
): string | null {
  if (event.kind !== "live" || event.startAt == null || !event.memberIds.length) return null;
  const names = event.memberIds.map((id) => members[id]?.name).filter((n): n is string => !!n);
  if (!names.length) return null;
  const keyword = `直播录像 ${names.join(" ")}`;
  const begin = Math.floor(event.startAt);
  const end = Math.max(begin + 60, Math.min(begin + 5 * 86400, Math.floor(nowSec)));
  const u = new URL("https://search.bilibili.com/all");
  u.searchParams.set("keyword", keyword);
  u.searchParams.set("duration", "4");
  u.searchParams.set("pubtime_begin_s", String(begin));
  u.searchParams.set("pubtime_end_s", String(end));
  return u.toString();
}
