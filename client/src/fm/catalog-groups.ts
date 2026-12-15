import { assert } from "./api-core";
import type { PerformanceDTO, SongsSessionDTO } from "./asfm";
import type { SongsFilterState } from "./songs-state";

export type CatalogSessionGroup =
  | { kind: "session"; key: string; session: SongsSessionDTO; items: PerformanceDTO[] }
  | { kind: "loose"; key: string; items: PerformanceDTO[] };

export interface CatalogDayGroup {
  key: string;
  day: string;
  items: PerformanceDTO[];
}

export function canGroupBySession(state: SongsFilterState): boolean {
  return state.sort === "newest" && !state.q
    && state.language === null && state.genre === null && state.mood === null
    && state.versionType === null && state.source === null && state.singing === "any"
    && !state.playableOnly && !state.studioOnly && !state.hasBiliOnly && !state.hasLyricsOnly;
}

export function groupBySession(
  items: readonly PerformanceDTO[],
  sessions: ReadonlyMap<string, SongsSessionDTO>,
): CatalogSessionGroup[] {
  const groups: CatalogSessionGroup[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    const sessionId = item.sessionId;
    if (sessionId === null) {
      if (last?.kind === "loose") last.items.push(item);
      else groups.push({ kind: "loose", key: item.id, items: [item] });
      continue;
    }
    if (last?.kind === "session" && last.session.id === sessionId) {
      last.items.push(item);
      continue;
    }
    const session = sessions.get(sessionId);
    assert(session, `曲库结果里没有场次 ${sessionId} 的摘要`);
    groups.push({ kind: "session", key: item.id, session, items: [item] });
  }
  return groups;
}

export function groupByDay(items: readonly PerformanceDTO[], dayOf: (item: PerformanceDTO) => string): CatalogDayGroup[] {
  const groups: CatalogDayGroup[] = [];
  for (const item of items) {
    const day = dayOf(item);
    const last = groups.at(-1);
    if (last?.day === day) last.items.push(item);
    else groups.push({ key: item.id, day, items: [item] });
  }
  return groups;
}

function memberKey(members: readonly string[]): string {
  return [...members].sort().join("、");
}

export function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  return memberKey(a) === memberKey(b);
}

export function sessionHeadMembers(
  rows: readonly { members: readonly string[] }[],
  sessionMembers: readonly string[],
): readonly string[] {
  const counts = new Map<string, { members: readonly string[]; count: number }>();
  for (const { members } of rows) {
    const key = memberKey(members);
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { members, count: 1 });
  }
  if (counts.size < 2) return sessionMembers;
  const top = [...counts.values()].reduce((best, entry) => entry.count > best.count ? entry : best);
  return top.count * 2 > rows.length ? top.members : sessionMembers;
}
