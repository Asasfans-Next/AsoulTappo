import type { TrackListItem } from "./trackText";

export type PlaylistOrder = "list" | "date";

const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sessionOf = (item: TrackListItem) => ("sessionId" in item && item.sessionId) || "";
const placeOf = (item: TrackListItem) => ("sessionTrackOrder" in item ? item.sessionTrackOrder : null) ?? Infinity;

/**
 * [items] by performance date; undated ones go last either way. [newestFirst] turns only the dates around: a day's
 * sessions stay together, each in the order it was sung, with songs of no known place after the rest; songs of no known
 * session close the day. Ties keep the list's own order.
 */
export function byPerformanceDate(items: readonly TrackListItem[], newestFirst: boolean): TrackListItem[] {
  return [...items].sort((a, b) => {
    if (!a.date || !b.date) return Number(!a.date) - Number(!b.date);
    if (a.date !== b.date) return newestFirst ? text(b.date, a.date) : text(a.date, b.date);
    const [s, t] = [sessionOf(a), sessionOf(b)];
    if (!s || !t) return Number(!s) - Number(!t);
    if (s !== t) return text(s, t);
    const [x, y] = [placeOf(a), placeOf(b)];
    return x === y ? 0 : x - y;
  });
}
