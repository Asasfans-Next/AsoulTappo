// What a live ticket is printed as, by the kind of broadcast it is of: a show with a key visual is a gala ticket across
// the album, one of three or more members a wide ticket with all of them, one put on without notice a slip off a roll,
// and the rest cinema tickets.
import type { LiveTicketMember, LiveTicketType } from "../../net/api";
import { faceIds } from "../schedule/memberLook";
import { showArt } from "../schedule/showArt";

export type TicketShape = "gala" | "crew" | "slip" | "film";

export function ticketShape(t: { type: LiveTicketType; title: string; members: readonly LiveTicketMember[]; date: string }): TicketShape {
  if (showArt(t.title, t.date)) return "gala";
  if (faceIds(t.members).length > 2) return "crew";
  return t.type === "surprise" ? "slip" : "film";
}
