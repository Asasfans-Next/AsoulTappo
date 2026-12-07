import { computed, ref, shallowRef, watch } from "vue";
import { DEFAULT_CALENDAR_MEMBERS, FOLLOWABLE_MEMBER_IDS } from "../calendar/types";
import { MEMBER_COLORS } from "../characterMeta";
import { isMirrorWindow } from "../composables/tauri";
import { requestDesktop } from "../desktop/transport";
import { STANDALONE } from "../edition";
import type { LiveTicket, LiveTicketMember, LiveTicketType, TicketFolderData } from "../net/api";
import { economy } from "./economy";
import { attempt, presenceTicketNew, status } from "./player";
import { settings } from "./settings";

export const ticketMembers = FOLLOWABLE_MEMBER_IDS;
export const ticketMemberName = (id: LiveTicketMember) => DEFAULT_CALENDAR_MEMBERS[id]!.name;
export const ticketMemberColor = (id: LiveTicketMember) => MEMBER_COLORS[ticketMemberName(id)] ?? "var(--c-600)";
export const ticketTypeLabels: Record<LiveTicketType, string> = {
  surprise: "突击", regular: "日常", radio: "电台", show: "节目", other: "其他",
};

export const ticketsEnabled = computed(() => !STANDALONE && economy.value?.tickets?.enabled === true);
export const ticketSave = computed(() => JSON.stringify([settings.serverUrl, status.value?.player]));
export const ticketFolder = shallowRef<TicketFolderData | null>(null);
export const ticketsLoading = ref(false);
export const ticketsError = ref("");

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
  if (!ticketsEnabled.value || !status.value || ticketsLoading.value) return;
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
