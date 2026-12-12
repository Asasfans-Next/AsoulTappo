// asoul.love's emoji reactions to the schedule's broadcasts, as the server passes them on by week
// (GET /api/calendar/reactions, server/app/reactions.py). Read only: they are added on asoul.love, which a card's
// reactions open. The other windows ask the desk window, which asks the server.
import { onScopeDispose, reactive, ref, watch } from "vue";
import { STANDALONE, serverFetch } from "../edition";
import { isMirrorWindow } from "../composables/tauri";
import { requestDesktop } from "../desktop/transport";
import { toScheduleDateKey } from "../calendar/time";
import type { CalendarEventItem, CalendarReaction, CalendarReactionsWeek } from "../calendar/types";
import { settings } from "./settings";

/** How long a week's reactions are shown as they came before they are asked for again (the server keeps them as
 *  long). */
export const REACTIONS_FRESH_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

/** Each broadcast's reactions by its id. A broadcast of asoul.love's without any has an empty list; one that is not
 *  asoul.love's (added on the server) has none. */
export const calendarReactions = reactive(new Map<string, readonly CalendarReaction[]>());
/** The server has no reactions to pass on: none is asked for until the server changes. */
const off = ref(false);
/** When each week was last asked for (ms). */
const asked = new Map<string, number>();
/** Counts the server changes: an answer that comes back after one is the last server's, and is dropped. */
let serverEpoch = 0;

watch(() => settings.serverUrl, () => {
  serverEpoch++;
  calendarReactions.clear();
  asked.clear();
  off.value = false;
});

/** The Monday of the week a broadcast starts in, in Beijing time, as asoul.love keeps its weeks. */
export function reactionWeek(event: Pick<CalendarEventItem, "startAt" | "startDate">): string | null {
  const day = event.startAt != null ? toScheduleDateKey(event.startAt, "beijing") : event.startDate;
  const m = day ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) : null;
  if (!m) return null;
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 6) % 7));
  return at.toISOString().slice(0, 10);
}

function isReaction(v: unknown): v is CalendarReaction {
  if (!v || typeof v !== "object") return false;
  const r = v as Partial<CalendarReaction>;
  return typeof r.emoji === "string" && r.emoji.length > 0 && r.emoji.length <= 16
    && typeof r.count === "number" && Number.isInteger(r.count) && r.count > 0;
}

function readWeek(v: unknown): CalendarReactionsWeek | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<CalendarReactionsWeek>;
  if (typeof o.week !== "string" || !o.reactions || typeof o.reactions !== "object" || Array.isArray(o.reactions)) {
    return null;
  }
  const reactions: Record<string, CalendarReaction[]> = {};
  for (const [id, list] of Object.entries(o.reactions)) {
    if (Array.isArray(list)) reactions[id] = list.filter(isReaction).map(({ emoji, count }) => ({ emoji, count }));
  }
  return { week: o.week, reactions };
}

function keep(data: CalendarReactionsWeek): void {
  for (const [id, list] of Object.entries(data.reactions)) calendarReactions.set(id, list);
}

/** The reactions to [week]'s broadcasts; "off" where the server passes none on, null where they could not be had. */
export async function loadCalendarReactions(week: string): Promise<CalendarReactionsWeek | "off" | null> {
  if (STANDALONE || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return null;
  const epoch = serverEpoch;
  if (isMirrorWindow) {
    const reply = await requestDesktop<CalendarReactionsWeek | "off" | null>("loadCalendarReactions", week).catch(() => null);
    if (epoch !== serverEpoch) return null;
    if (reply === "off") return reply;
    const data = readWeek(reply);
    if (data) keep(data);
    return data;
  }
  const base = settings.serverUrl.replace(/\/+$/, "");
  if (!base) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await serverFetch(`${base}/api/calendar/reactions?week=${week}`, { method: "GET", signal: controller.signal });
    if (epoch !== serverEpoch) return null;
    if (res.status === 404) return "off";
    if (res.status !== 200) return null;
    const data = readWeek(await res.json());
    if (epoch !== serverEpoch) return null;
    if (data) keep(data);
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function freshen(week: string): Promise<void> {
  if (off.value || Date.now() - (asked.get(week) ?? -Infinity) < REACTIONS_FRESH_MS) return;
  asked.set(week, Date.now());
  if ((await loadCalendarReactions(week)) === "off") off.value = true;
}

/** Keeps the reactions of the weeks [weeks] names fresh while [active]: each asked for when it comes into sight, and
 *  every REACTIONS_FRESH_MS while it stays there. For a component's setup or another effect scope. */
export function useCalendarReactions(weeks: () => readonly string[], active: () => boolean): void {
  if (STANDALONE) return;
  const refresh = () => {
    if (active()) for (const week of weeks()) void freshen(week);
  };
  watch(() => [weeks().join(), active()], refresh, { immediate: true });
  const timer = setInterval(refresh, REACTIONS_FRESH_MS);
  onScopeDispose(() => clearInterval(timer));
}
