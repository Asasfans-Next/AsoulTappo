import { computed, ref, shallowRef, watch } from "vue";
import { toScheduleDateKey } from "../calendar/time";
import { DEFAULT_CALENDAR_MEMBERS, FOLLOWABLE_MEMBER_IDS } from "../calendar/types";
import { MEMBER_COLORS } from "../characterMeta";
import { isMirrorWindow } from "../composables/tauri";
import { requestDesktop } from "../desktop/transport";
import { STANDALONE } from "../edition";
import { ApiError, type LiveTicket, type LiveTicketMember, type LiveTicketType, type TicketFolderData,
  type TicketFace, type TicketMakeupOffer } from "../net/api";
import { economy } from "./economy";
import { attempt, online, presenceTicketNew, status } from "./player";
import { settings } from "./settings";

export const ticketMembers = FOLLOWABLE_MEMBER_IDS;
export const ticketMemberName = (id: LiveTicketMember) => DEFAULT_CALENDAR_MEMBERS[id]!.name;
export const ticketMemberColor = (id: LiveTicketMember) => MEMBER_COLORS[ticketMemberName(id)] ?? "var(--c-600)";
export const ticketTypeLabels: Record<LiveTicketType, string> = {
  surprise: "突击", regular: "日常", radio: "电台", show: "节目", other: "其他",
};

/** The broadcast's date as the schedule shows it, in its time zone setting. */
export const ticketDate = (t: TicketFace): string =>
  t.startAt == null ? t.date : toScheduleDateKey(t.startAt, settings.scheduleZone);
export const ticketsEnabled = computed(() => !STANDALONE && economy.value?.tickets?.enabled === true);
export const ticketSave = computed(() => JSON.stringify([settings.serverUrl, status.value?.player]));
export const ticketFolder = shallowRef<TicketFolderData | null>(null);
export const ticketsLoading = ref(false);
export const ticketsError = ref("");
export const ticketBuying = ref(false);
export const ticketBuyError = ref("");
/** When the folder was last read, on this window's clock (ms). The progress of a broadcast on now counts on from it. */
export const ticketsReadAt = ref(0);

// Which tickets were looked at in the folder is kept on this device, per save: the newest earnedAt the folder was open
// for. The server's seen mark belongs to the desk's bubble, which stays until it is closed there.
const FOLDER_SEEN_KEY = "asoultappo.tickets.folderSeen.v1";
function folderSeenMarks(): Record<string, number> {
  try {
    const marks: unknown = JSON.parse(localStorage.getItem(FOLDER_SEEN_KEY) ?? "{}");
    return marks && typeof marks === "object" && !Array.isArray(marks) ? marks as Record<string, number> : {};
  } catch {
    return {};
  }
}
/** The newest earnedAt looked at in the folder for this save; null before its folder was first read on this device. */
export const ticketsSeenAt = ref<number | null>(folderSeenMarks()[ticketSave.value] ?? null);

const unread = shallowRef<LiveTicket[]>([]);
export const ticketNotice = computed(() => unread.value[0]);
const dismissed = new Set<string>();
const confirming = new Set<string>();
let generation = 0;

export function mergeTickets(current: LiveTicket[], incoming: LiveTicket[]): LiveTicket[] {
  const merged = new Map(current.map((ticket) => [ticket.eventId, ticket]));
  for (const ticket of incoming) {
    const prior = merged.get(ticket.eventId);
    if (!prior || prior.watchedSeconds <= ticket.watchedSeconds) merged.set(ticket.eventId, ticket);
  }
  return [...merged.values()];
}

export async function readTicketFolder(): Promise<TicketFolderData | null> {
  if (STANDALONE) return null;
  const answer = await attempt((api) => api.tickets());
  return answer?.ok ? answer.value : null;
}

function requestTicketFolder(): Promise<TicketFolderData | null> {
  return isMirrorWindow ? requestDesktop<TicketFolderData | null>("readTicketFolder") : readTicketFolder();
}

function takeFolder(folder: TicketFolderData): void {
  ticketFolder.value = folder;
  ticketsReadAt.value = Date.now();
}

export async function loadTicketFolder(): Promise<void> {
  if (!ticketsEnabled.value || !status.value || ticketsLoading.value || ticketBuying.value) return;
  const save = generation;
  ticketsLoading.value = true;
  ticketsError.value = "";
  try {
    const answer = await requestTicketFolder();
    if (save !== generation) return;
    if (answer) takeFolder(answer);
    else ticketsError.value = "票夹加载失败";
  } catch {
    if (save === generation) ticketsError.value = "票夹加载失败";
  } finally {
    if (save === generation) ticketsLoading.value = false;
  }
}

let refreshing = false;
/**
 * Reads the folder again while a broadcast is on, for its progress. Nothing waits on it and a failure shows nothing. The
 * answer is dropped if the folder changed while it was on the way (a full read or a makeup came first).
 */
export async function refreshTicketFolder(): Promise<void> {
  if (!ticketsEnabled.value || !status.value || ticketsLoading.value || ticketBuying.value || refreshing) return;
  const save = generation;
  const before = ticketFolder.value;
  refreshing = true;
  try {
    const answer = await requestTicketFolder();
    if (answer && save === generation && ticketFolder.value === before && !ticketsLoading.value && !ticketBuying.value) {
      takeFolder(answer);
    }
  } catch {
    // The next read tries again.
  } finally {
    refreshing = false;
  }
}

/** How far past a read its progress is counted on: a little over the time between reads, so an old read (the page or
 * the desk was away) is not taken much further than the server may have counted. */
const PROGRESS_AHEAD_MS = 90_000;
/**
 * The seconds a broadcast's ticket has by [nowMs]: those the folder read at [readAtMs] gave, and those since then up to
 * the broadcast's end, no more than the ticket needs.
 */
export function watchedBy(watched: number, readAtMs: number, nowMs: number, required: number, endSec?: number | null): number {
  const until = endSec == null ? nowMs : Math.min(nowMs, endSec * 1000);
  const ahead = Math.min(PROGRESS_AHEAD_MS, Math.max(0, until - readAtMs));
  return Math.min(required, watched + Math.floor(ahead / 1000));
}

/** A broadcast on now whose ticket is being earned: its seconds as the folder read at [readAt] (ms) had them, and the
 *  seconds that earn it. */
export interface TicketProgress { watched: number; readAt: number; required: number }
/** Each broadcast on now whose ticket is being earned, while the desk is online, by event id. */
export const ticketProgress = computed(() => {
  const by = new Map<string, TicketProgress>();
  const folder = ticketFolder.value;
  const required = folder?.requiredSeconds ?? 0;
  if (!online.value || !required) return by;
  for (const w of folder?.watching ?? []) by.set(w.eventId, { watched: w.watchedSeconds, readAt: ticketsReadAt.value, required });
  return by;
});

/** Tickets earned live after [seenAt]. A ticket made up for was bought in sight, so it does not count. */
export function countUnseenTickets(tickets: readonly LiveTicket[], seenAt: number | null): number {
  return seenAt == null ? 0 : tickets.filter((t) => !t.makeup && t.earnedAt > seenAt).length;
}
export const unseenTicketCount = computed(() => countUnseenTickets(ticketFolder.value?.tickets ?? [], ticketsSeenAt.value));

/** The tickets of the folder that [which] picks (all of them by default) count as looked at, and so does every
 *  ticket earned before them. */
export function markTicketsSeen(which: (t: LiveTicket) => boolean = () => true): void {
  const folder = ticketFolder.value;
  if (!folder) return;
  const marks = folderSeenMarks();
  const at = Math.max(ticketsSeenAt.value ?? 0, marks[ticketSave.value] ?? 0,
    ...folder.tickets.filter(which).map((t) => t.earnedAt));
  ticketsSeenAt.value = at;
  if (marks[ticketSave.value] === at) return;
  marks[ticketSave.value] = at;
  try {
    localStorage.setItem(FOLDER_SEEN_KEY, JSON.stringify(marks));
  } catch {
    // Storage is full or off: the count holds for this run.
  }
}

const BUY_ERROR = "补票失败";
type PurchaseReply = { ticket: LiveTicket } | { error: string };

/** Runs in the desk window, which owns the save's balance. */
export async function purchaseTicket(eventId: string, price: number): Promise<PurchaseReply> {
  if (STANDALONE) return { error: BUY_ERROR };
  const reply = await attempt((api) => api.makeupTicket(eventId, price));
  if (!reply?.ok) {
    return { error: reply?.error instanceof ApiError ? reply.error.message : BUY_ERROR };
  }
  if (status.value) status.value = { ...status.value, shards: reply.value.shards };
  return { ticket: reply.value.ticket };
}

export async function buyTicketMakeup(offer: TicketMakeupOffer): Promise<void> {
  const folder = ticketFolder.value;
  if (!ticketsEnabled.value || ticketBuying.value || ticketsLoading.value || !folder?.makeupOffers) return;
  const save = generation;
  ticketBuying.value = true;
  ticketBuyError.value = "";
  try {
    const reply = await (isMirrorWindow
      ? requestDesktop<PurchaseReply>("purchaseTicket", offer.eventId, offer.price)
      : purchaseTicket(offer.eventId, offer.price));
    if (save !== generation) return;
    if ("ticket" in reply) {
      ticketFolder.value = {
        ...folder,
        tickets: mergeTickets(folder.tickets, [reply.ticket]),
        makeupOffers: folder.makeupOffers.filter((item) => item.eventId !== offer.eventId),
      };
    } else ticketBuyError.value = reply.error;
  } catch {
    if (save === generation) ticketBuyError.value = BUY_ERROR;
  } finally {
    if (save === generation) {
      ticketBuying.value = false;
      void loadTicketFolder();
    }
  }
}

async function confirmSeen(eventId: string): Promise<void> {
  if (confirming.has(eventId)) return;
  confirming.add(eventId);
  const save = generation;
  try {
    await attempt((api) => api.seeTicket(eventId));
  } finally {
    if (save === generation) confirming.delete(eventId);
  }
}

export function dismissTicketNotice(eventId: string): void {
  if (ticketNotice.value?.eventId !== eventId) return;
  dismissed.add(eventId);
  unread.value = unread.value.slice(1);
  void confirmSeen(eventId);
}

watch([ticketSave, ticketsEnabled], () => {
  generation++;
  unread.value = [];
  dismissed.clear();
  confirming.clear();
  ticketFolder.value = null;
  ticketsLoading.value = false;
  ticketsError.value = "";
  ticketBuying.value = false;
  ticketBuyError.value = "";
  ticketsReadAt.value = 0;
  ticketsSeenAt.value = folderSeenMarks()[ticketSave.value] ?? null;
}, { flush: "sync" });

/** When this run started, in seconds: a ticket earned since then is one the desk has just told of. A window opened
 *  later in the run (the panel) takes the desk's as it syncs (desktop/bridge.ts). */
let runStartedSec = Date.now() / 1000;
export const ticketRunStarted = (): number => runStartedSec;
export function joinTicketRun(startedSec: number): void {
  runStartedSec = startedSec;
}
// The tickets a save already had when its folder is first read on this device are not new; those earned in this run
// are, as long as the folder has not been looked at.
watch(ticketFolder, (folder) => {
  if (folder && ticketsSeenAt.value == null) markTicketsSeen((t) => t.earnedAt < runStartedSec);
});

watch([presenceTicketNew, ticketsEnabled], ([pending, enabled]) => {
  if (!enabled || isMirrorWindow) return;
  const ids = new Set(pending.map((ticket) => ticket.eventId));
  for (const id of dismissed) {
    if (ids.has(id)) void confirmSeen(id);
    else dismissed.delete(id);
  }
  const stillUnread = (ticket: LiveTicket) => ids.has(ticket.eventId) && !dismissed.has(ticket.eventId);
  unread.value = mergeTickets(unread.value.filter(stillUnread), pending.filter(stillUnread));
}, { immediate: true });
