export const LIVE_REMIND_LEADS = [0, 5, 15, 30] as const;
export type LiveRemindLead = (typeof LIVE_REMIND_LEADS)[number];

export type CalendarEventKind = "live" | "other";
export type CalendarEventStatus = "confirmed" | "tentative" | "cancelled";

export interface CalendarMember {
  name: string;
  characterId: string | null;
  uid: string;
  roomId: string | null;
}

export interface CalendarLinks {
  live: string | null;
  original: string | null;
  replay: string | null;
}

export interface CalendarEventItem {
  id: string;
  revision: number;
  title: string;
  description: string;
  location: string;
  categories: string[];
  label: string | null;
  kind: CalendarEventKind;
  status: CalendarEventStatus;
  memberIds: string[];
  pinned: boolean;
  allDay: boolean;
  startAt: number | null;
  endAt: number | null;
  startDate: string | null;
  endDate: string | null;
  links: CalendarLinks;
}

/** One emoji asoul.love's visitors reacted to a broadcast with, and how many times. */
export interface CalendarReaction {
  emoji: string;
  count: number;
}

/** asoul.love's reactions to one week's broadcasts, by this server's event id (GET /api/calendar/reactions); a
 *  broadcast of asoul.love's without any has an empty list. */
export interface CalendarReactionsWeek {
  week: string;
  reactions: Record<string, CalendarReaction[]>;
}

export interface CalendarWindow {
  from: string;
  until: string;
}

export interface CalendarResponse {
  version: string;
  serverTime: number;
  timezone: string;
  window: CalendarWindow;
  stale: boolean;
  members: Record<string, CalendarMember>;
  events: CalendarEventItem[];
}

export interface LiveStarItem {
  id: string;
  endAt: number;
}

export interface LiveCalendarState {
  snapshot: CalendarResponse | null;
  syncedAt: number;
  clockOffsetMs?: number;
  loading: boolean;
  error: string;
  unsupported: boolean;
}

export interface LiveAlert {
  event: CalendarEventItem;
  firedAt: number;
  expiresAt: number;
}

export const FOLLOWABLE_MEMBER_IDS = ["diana", "eileen", "bella", "fiona", "gladys", "asoul"] as const;
export type FollowableMemberId = (typeof FOLLOWABLE_MEMBER_IDS)[number];

export const DEFAULT_CALENDAR_MEMBERS: Readonly<Record<string, CalendarMember>> = {
  diana: { name: "嘉然", characterId: "嘉然", uid: "672328094", roomId: "22637261" },
  eileen: { name: "乃琳", characterId: "乃琳", uid: "672342685", roomId: "22625027" },
  bella: { name: "贝拉", characterId: "贝拉", uid: "672353429", roomId: "22632424" },
  fiona: { name: "心宜", characterId: "心宜", uid: "3537115310721181", roomId: "30849777" },
  gladys: { name: "思诺", characterId: "思诺", uid: "3537115310721781", roomId: "30858592" },
  asoul: { name: "A-SOUL", characterId: null, uid: "703007996", roomId: "22632157" },
  ava: { name: "向晚", characterId: null, uid: "672346917", roomId: "22625025" },
  carol: { name: "珈乐", characterId: null, uid: "351609538", roomId: "22634198" },
};
