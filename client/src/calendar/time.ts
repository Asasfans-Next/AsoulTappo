export type ScheduleZone = "local" | "beijing";

const BJ_OFFSET_MIN = 8 * 60;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Formats (year, month 1..12, day 1..31) into "YYYY-MM-DD". */
export function formatDateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

/** Converts a Unix timestamp in seconds to its schedule date key. */
export function toScheduleDateKey(unixSec: number, zone: ScheduleZone): string {
  if (zone === "beijing") {
    const date = new Date((unixSec + BJ_OFFSET_MIN * 60) * 1000);
    return formatDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  const date = new Date(unixSec * 1000);
  return formatDateKey(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** Converts a Unix timestamp in seconds to the schedule clock text ("HH:mm"). */
export function formatScheduleTime(unixSec: number, zone: ScheduleZone): string {
  if (zone === "beijing") {
    const date = new Date((unixSec + BJ_OFFSET_MIN * 60) * 1000);
    return `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`;
  }
  const date = new Date(unixSec * 1000);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Whether the system clock uses UTC+8 at this timestamp. */
export function hasBeijingOffset(unixSec: number): boolean {
  return new Date(unixSec * 1000).getTimezoneOffset() === -BJ_OFFSET_MIN;
}
