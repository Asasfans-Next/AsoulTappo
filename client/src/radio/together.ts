// Listening together in a room (design section 9, as LEN ruled it: songs are requested, and play in the order they
// were requested, a few of anyone's at a time; nobody steers, only whoever asked for a song can cut it short). The
// server keeps the room's list and its clock (server/app/listen.py); every listener plays the song at the server's
// position. This is the state the desk keeps of it (radio/listen.ts fills it) and the panel mirrors.
import { reactive } from "vue";
import type { PerformanceDTO } from "../fm/asfm";

export interface TogetherEntry {
  id: string;
  /** The member who requested it. */
  by: string;
  performanceId: string;
  durationMs: number;
  at: number;
}

export const together = reactive({
  /** The room's server keeps a list. */
  available: false,
  /** This member is listening. */
  joined: false,
  listeners: [] as string[],
  /** The song playing for the room, and when it started there (the server's ms clock). */
  current: null as { entry: TogetherEntry; startedAt: number } | null,
  /** The songs waiting, in order. */
  queue: [] as TogetherEntry[],
  /** The room's songs as the catalog has them; one it does not have is missing. */
  tracks: {} as Record<string, PerformanceDTO>,
  /** Songs one member may have in the list, as the server says. */
  perMember: 2,
  /** The server's clock minus this machine's, in ms. */
  offsetMs: 0,
});

/** Where the room's song is now, in seconds into it. */
export function togetherPositionSec(now = Date.now()): number {
  const current = together.current;
  if (!current) return 0;
  return Math.max(0, Math.min(current.entry.durationMs, now + together.offsetMs - current.startedAt)) / 1000;
}

/** How many of this member's requests are in the room's list, the one playing included. */
export function myRequests(me: string | null): number {
  if (!me) return 0;
  const mine = together.queue.filter((entry) => entry.by === me).length;
  return mine + (together.current?.entry.by === me ? 1 : 0);
}

/** The room is playing this member's request, which only they can cut short. */
export function myTurn(me: string | null): boolean {
  return !!me && together.current?.entry.by === me;
}
