// How a broadcast's members look on the calendar, the schedule's tickets and the album: whose faces stand for them, the
// colour they stand on and the ink that reads on it; and what kind of broadcast it is, as far as its look goes.
import type { CalendarEventItem, CalendarMember } from "../../calendar/types";
import { isGroupStream, memberColorForId, shownMemberIds } from "./scheduleView";

/** The members in the order they are listed everywhere; the three of a group stream stand side by side. */
export const FACE_ORDER = ["diana", "eileen", "bella", "fiona", "gladys"] as const;
const GROUP_IDS: readonly string[] = ["diana", "eileen", "bella"];

/** Whose faces stand for a broadcast: the three of A-SOUL for a group stream with nobody named, else those named. */
export function faceIds(memberIds: readonly string[]): string[] {
  const shown = shownMemberIds(memberIds);
  if (isGroupStream(memberIds) && !shown.some((id) => (FACE_ORDER as readonly string[]).includes(id))) return [...GROUP_IDS];
  return FACE_ORDER.filter((id) => shown.includes(id));
}

const DARK_INK = "#2B1519";
const LIGHT_INK = "#FFFFFF";
/** Dark ink on the light member colours, white on the deep ones. */
export function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.25 ? DARK_INK : LIGHT_INK;
}

export interface MemberLook {
  /** Members with a face, in FACE_ORDER. */
  ids: string[];
  /** CSS background they stand on: one member's colour, or several side by side, deepened so white reads on all. */
  wash: string;
  /** Text on `wash`. */
  ink: string;
}
export function memberLook(
  memberIds: readonly string[],
  members?: Readonly<Record<string, CalendarMember>>,
): MemberLook {
  const ids = faceIds(memberIds);
  const colors = ids.map((id) => memberColorForId(id, members)).filter((c): c is string => !!c);
  if (!colors.length) return { ids, wash: "var(--c-500)", ink: "var(--ink-solid)" };
  if (colors.length === 1) return { ids, wash: colors[0]!, ink: inkOn(colors[0]!) };
  const deep = colors.map((c) => `color-mix(in srgb, ${c} 62%, ${DARK_INK})`);
  return { ids, wash: `linear-gradient(90deg, ${deep.join(", ")})`, ink: LIGHT_INK };
}

const SHOW_LABEL = /节目|生日会|纪念回|晚会/;
const FESTIVAL = /[一二三四五六七八九十]+周年|生日会|演唱会/;
/** What a show celebrates (六周年, 生日会, 演唱会), or none: only of a show, as other broadcasts talk about them too. */
export function festivalOf(event: Pick<CalendarEventItem, "label" | "title">): string | null {
  return SHOW_LABEL.test(event.label ?? "") ? event.title.match(FESTIVAL)?.[0] ?? null : null;
}

/** A programme's name and what this one is called (A-SOUL团综: 谁是卧底); no name when the title is not in that shape. */
export function splitProgramme(title: string): { programme: string; name: string } {
  const m = title.match(/^([^:：【】]{2,20})[:：]\s*(.+)$/);
  return m ? { programme: m[1]!.trim(), name: m[2]!.trim() } : { programme: "", name: title };
}

/** A title's leading tag and the rest (【3D歌舞】今日宜取暖): the tag goes by the members, not before the title. */
export function splitTag(title: string): { tag: string; rest: string } {
  const m = title.match(/^【([^】]{1,12})】\s*(.+)$/);
  return m ? { tag: m[1]!.trim(), rest: m[2]!.trim() } : { tag: "", rest: title };
}

/** How long the save stayed with a broadcast: 46 分, 2 小时, 1 小时 5 分. */
export function stayText(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60);
  return [h ? `${h} 小时` : "", m || !h ? `${m} 分` : ""].filter(Boolean).join(" ");
}
