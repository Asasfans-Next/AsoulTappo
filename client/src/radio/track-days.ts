import type { RecentTrack } from "../fm/recent-tracks";
import type { PerformanceDTO } from "../fm/asfm";

export const beijingDay = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
export const beijingYear = (ms: number) => Number(beijingDay(ms).slice(0, 4));

const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function monthDay(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${month}月${day}日`;
}

export function catalogDayLabel(date: string, currentYear: number): string {
  if (!date) return "没有日期";
  const year = Number(date.slice(0, 4));
  const prefix = year === currentYear ? "" : `${year}年`;
  return `${prefix}${monthDay(date)} ${weekdays[new Date(date).getUTCDay()]}`;
}

export function recentDays(tracks: readonly RecentTrack[], now: number) {
  const today = beijingDay(now);
  const yesterday = beijingDay(now - 86_400_000);
  const groups = new Map<string, PerformanceDTO[]>();
  for (const { track, playedAt } of tracks) {
    const day = beijingDay(playedAt);
    const items = groups.get(day) ?? [];
    items.push(track);
    groups.set(day, items);
  }
  return Array.from(groups, ([day, items]) => ({
    day, items, label: day === today ? "今天" : day === yesterday ? "昨天" : monthDay(day),
  }));
}
