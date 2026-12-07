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
import { attempt, presenceTicketNew, status } from "./player";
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

export async function loadTicketFolder(): Promise<void> {
  if (!ticketsEnabled.value || !status.value || ticketsLoading.value || ticketBuying.value) return;
  const save = generation;
  ticketsLoading.value = true;
  ticketsError.value = "";
  try {
    const answer = await (isMirrorWindow
      ? requestDesktop<TicketFolderData | null>("readTicketFolder")
      : readTicketFolder());
    if (save !== generation) return;
    if (answer) ticketFolder.value = answer;
    else ticketsError.value = "票夹加载失败";
  } catch {
    if (save === generation) ticketsError.value = "票夹加载失败";
  } finally {
    if (save === generation) ticketsLoading.value = false;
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
}, { flush: "sync" });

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
