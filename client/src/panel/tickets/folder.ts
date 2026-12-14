// What the ticket folder (TicketFolder.vue) has for a month: the tickets held, those still to make up for, those missed
// for good. Kept apart from the component so the schedule's heading and the folder work it out from one set of
// broadcasts, and so it can be tested.
import { liveTitle } from "../../calendar/title";
import { toScheduleDateKey, type ScheduleZone } from "../../calendar/time";
import { FOLLOWABLE_MEMBER_IDS, type CalendarEventItem } from "../../calendar/types";
import type { LiveTicket, LiveTicketMember, TicketFace, TicketMakeupOffer, TicketWatching } from "../../net/api";
import { getTicketState, isPreLive } from "../schedule/scheduleView";

/** held: the save has its ticket. makeup: missed, and the server still offers it for shards. missed: missed for good. */
export type FolderState = "held" | "makeup" | "missed";

export interface FolderEntry {
  id: string;
  /** Schedule date key of the start, "YYYY-MM-DD". */
  date: string;
  start: number;
  /** When it ended, as the schedule has it (two hours after the start without an end); null for a ticket or offer the
   *  schedule no longer has. */
  end: number | null;
  title: string;
  members: LiveTicketMember[];
  /** The schedule's type label of the broadcast ("" when the schedule no longer has it). */
  label: string;
  state: FolderState;
  ticket?: LiveTicket;
  offer?: TicketMakeupOffer;
}

export interface FolderInput {
  events: readonly CalendarEventItem[];
  tickets: readonly LiveTicket[];
  offers: readonly TicketMakeupOffer[];
  /** "YYYY-MM". */
  monthKey: string;
  nowSec: number;
  zone: ScheduleZone;
}

/** Without an end in the schedule a broadcast is taken to run two hours, as the schedule's own ticket states do. */
const ASSUMED_LENGTH_SEC = 7200;
/** The server offers a missed broadcast two minutes after it ends (server/app/tickets.py MAKEUP_DELAY_SECONDS). Until
 *  then, a broadcast without a ticket is not yet missed and is left out. */
export const MAKEUP_OPENS_SEC = 125;

const isMember = (id: string): id is LiveTicketMember => (FOLLOWABLE_MEMBER_IDS as readonly string[]).includes(id);

/** The broadcast's date as the schedule shows it. */
export const faceDate = (t: TicketFace, zone: ScheduleZone): string =>
  t.startAt == null ? t.date : toScheduleDateKey(t.startAt, zone);

/** The first day the save has a ticket of or could make up for: before it, a broadcast is nobody's to have missed. */
export function folderSince(input: Pick<FolderInput, "tickets" | "offers" | "zone">): string {
  return [...input.tickets, ...input.offers].map((t) => faceDate(t, input.zone)).sort()[0] ?? "";
}

/**
 * The month's member broadcasts that are over, oldest first, each with the save's ticket, its make-up offer, or
 * neither (missed). A broadcast is in when:
 * - it is a timed, not cancelled live of a member (the server's tickets.ticket_event), on or after `folderSince`;
 * - and the save holds its ticket (even while it still runs: the ticket is earned at fifteen minutes), or the server
 *   offers it, or it ended more than MAKEUP_OPENS_SEC ago.
 * Tickets and offers of the month the schedule no longer has are in as they are.
 */
export function folderEntries(input: FolderInput): FolderEntry[] {
  const { events, tickets, offers, monthKey, nowSec, zone } = input;
  const got = new Map(tickets.map((t) => [t.eventId, t]));
  const owed = new Map(offers.map((t) => [t.eventId, t]));
  const since = folderSince(input);
  const out = new Map<string, FolderEntry>();
  if (since) {
    for (const ev of events) {
      const members = ev.memberIds.filter(isMember);
      if (ev.kind !== "live" || ev.status === "cancelled" || ev.allDay || ev.startAt == null || !members.length) continue;
      const date = toScheduleDateKey(ev.startAt, zone);
      if (!date.startsWith(monthKey) || date < since) continue;
      const ticket = got.get(ev.id), offer = owed.get(ev.id);
      const end = ev.endAt ?? ev.startAt + ASSUMED_LENGTH_SEC;
      if (!ticket && !offer && nowSec < end + MAKEUP_OPENS_SEC) continue;
      out.set(ev.id, {
        id: ev.id, date, start: ev.startAt, end, title: liveTitle(ev.title, ev.label), members, label: ev.label ?? "",
        state: ticket ? "held" : offer ? "makeup" : "missed", ticket, offer,
      });
    }
  }
  for (const t of [...tickets, ...offers]) {
    const date = faceDate(t, zone);
    if (out.has(t.eventId) || !date.startsWith(monthKey)) continue;
    const ticket = got.get(t.eventId), offer = owed.get(t.eventId);
    out.set(t.eventId, {
      id: t.eventId, date, start: t.startAt ?? 0, end: null, title: liveTitle(t.title), members: t.memberIds, label: "",
      state: ticket ? "held" : "makeup", ticket, offer,
    });
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.id.localeCompare(b.id));
}

/** What the schedule's heading says of the folder's month: how many tickets it holds, and 全勤 once it holds every
 *  member broadcast of the month that is over (and at least one). */
export function folderSummary(entries: readonly FolderEntry[]): { held: number; full: boolean } {
  const held = entries.filter((e) => e.state === "held").length;
  return { held, full: held > 0 && held === entries.length };
}

/** The whole days left to make a missed broadcast up for: the server takes it until `days` days after its end (the
 *  last day counts as one). Null without its end or the terms. */
export function makeupDaysLeft(end: number | null, days: number | undefined, nowSec: number): number | null {
  if (end == null || days == null) return null;
  return Math.max(1, Math.ceil((end + days * 86400 - nowSec) / 86400));
}

/** Each ticket's number: the first the save got is 1. */
export function ticketNumbers(tickets: readonly LiveTicket[], zone: ScheduleZone): Map<string, number> {
  const earned = [...tickets].sort((a, b) => faceDate(a, zone).localeCompare(faceDate(b, zone)) || a.earnedAt - b.earnedAt);
  return new Map(earned.map((t, i) => [t.eventId, i + 1]));
}

export interface WatchingEntry {
  id: string;
  /** Schedule date key of the start. */
  date: string;
  title: string;
  members: LiveTicketMember[];
  label: string;
  end: number | null;
}

/**
 * The broadcasts whose tickets are being earned, as the folder shows them at its end: those the server has the
 * save watching that are on now past their lead-in, are in the schedule, and whose ticket the save does not hold yet.
 * In the server's order (by start).
 */
export function watchingEntries(input: {
  watching: readonly TicketWatching[];
  events: readonly CalendarEventItem[];
  tickets: readonly LiveTicket[];
  nowSec: number;
  zone: ScheduleZone;
}): WatchingEntry[] {
  const { watching, events, tickets, nowSec, zone } = input;
  const held = new Set(tickets.map((t) => t.eventId));
  const byId = new Map(events.map((ev) => [ev.id, ev]));
  const out: WatchingEntry[] = [];
  for (const w of watching) {
    const ev = byId.get(w.eventId);
    if (!ev || held.has(w.eventId) || ev.startAt == null) continue;
    if (getTicketState(ev, nowSec, zone) !== "live" || isPreLive(ev, nowSec, zone)) continue;
    const members = ev.memberIds.filter(isMember);
    if (!members.length) continue;
    out.push({
      id: ev.id, date: toScheduleDateKey(ev.startAt, zone), title: liveTitle(ev.title, ev.label), members,
      label: ev.label ?? "", end: ev.endAt,
    });
  }
  return out;
}
