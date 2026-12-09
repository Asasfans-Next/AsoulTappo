// The tap heatmap of the settings page (TapHeatmap.vue): a column a week, Monday on top, the last column this week.
// Days are China dates (YYYY-MM-DD) from the server; all date math here is in UTC so the local zone never shifts them.

export const HEAT_WEEKS = 53;
/** Month labels closer than this many columns to the next one are dropped (the leading partial month's). */
export const MONTH_GAP = 3;
const DAY_MS = 86400000;
const WEEKDAYS = "一二三四五六日";

export interface HeatCell {
  day: string;
  taps: number;
  /** 0 for no taps, else 1 to 4 by the save's own quartiles (levelOf). */
  level: number;
  /** The tooltip: the date, its weekday and the taps. */
  label: string;
}
export interface Heatmap {
  /** HEAT_WEEKS columns of Monday-first days; the last stops at today. */
  columns: HeatCell[][];
  /** The column each month label sits over, oldest first. */
  months: { col: number; label: string }[];
  total: number;
  best: number;
  /** The longest run of consecutive days with taps, in days. */
  streak: number;
}

const ms = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
/** 0 for Monday through 6 for Sunday. */
const weekdayOf = (t: number) => (new Date(t).getUTCDay() + 6) % 7;

/** The first day drawn: the Monday [weeks] - 1 weeks before the Monday of [today]'s week. */
export function firstDay(today: string, weeks = HEAT_WEEKS): string {
  const t = ms(today);
  return iso(t - (weekdayOf(t) + (weeks - 1) * 7) * DAY_MS);
}

/**
 * Levels by quartile of the days with taps: a day's level is the quarter its rank falls in, counting ties at their
 * highest rank, so the best day is always level 4 and a single day or equal days are level 4 too.
 */
export function levelOf(values: number[]): (taps: number) => number {
  const sorted = values.filter((n) => n > 0).sort((a, b) => a - b);
  const n = sorted.length;
  return (taps) => {
    if (taps <= 0 || !n) return 0;
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] <= taps) lo = mid + 1;
      else hi = mid;
    }
    return Math.min(4, Math.max(1, Math.ceil((4 * lo) / n)));
  };
}

/** The longest run of consecutive days with taps among [days], in order. */
export function longestStreak(days: { taps: number }[]): number {
  let best = 0;
  let run = 0;
  for (const d of days) {
    run = d.taps > 0 ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/** [withYear]: a day of another year than today's, so the two Decembers of the map tell apart. */
export function cellLabel(day: string, taps: number, withYear = false): string {
  const t = ms(day);
  const date = `${withYear ? `${day.slice(0, 4)}年` : ""}${+day.slice(5, 7)}月${+day.slice(8, 10)}日 周${WEEKDAYS[weekdayOf(t)]}`;
  return `${date} · ${taps > 0 ? `${taps.toLocaleString("en-US")} 下` : "没有敲击"}`;
}

export function buildHeatmap(days: { day: string; taps: number }[], today: string, weeks = HEAT_WEEKS): Heatmap {
  const start = ms(firstDay(today, weeks));
  const end = ms(today);
  const taps = new Map<string, number>();
  for (const d of days) {
    const t = ms(d.day);
    if (t >= start && t <= end && d.taps > 0) taps.set(d.day, (taps.get(d.day) ?? 0) + d.taps);
  }
  const level = levelOf([...taps.values()]);
  const columns: HeatCell[][] = [];
  const months: { col: number; label: string }[] = [];
  const all: HeatCell[] = [];
  for (let col = 0; col < weeks; col++) {
    const monday = start + col * 7 * DAY_MS;
    const month = new Date(monday).getUTCMonth();
    if (col === 0 || month !== new Date(monday - 7 * DAY_MS).getUTCMonth()) {
      if (months.length && col - months[months.length - 1].col < MONTH_GAP) months.pop();
      months.push({ col, label: `${month + 1}月` });
    }
    const column: HeatCell[] = [];
    for (let row = 0; row < 7; row++) {
      const t = monday + row * DAY_MS;
      if (t > end) break;
      const day = iso(t);
      const n = taps.get(day) ?? 0;
      column.push({ day, taps: n, level: level(n), label: cellLabel(day, n, day.slice(0, 4) !== today.slice(0, 4)) });
    }
    columns.push(column);
    all.push(...column);
  }
  return {
    columns,
    months,
    total: all.reduce((sum, c) => sum + c.taps, 0),
    best: all.reduce((m, c) => Math.max(m, c.taps), 0),
    streak: longestStreak(all),
  };
}
