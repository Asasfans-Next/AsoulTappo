import type { SessionsQueryParams, SessionsSort } from "../fm/api";
import type { LiveSessionDetailDTO, LiveSessionSummaryDTO, MemberName } from "../fm/asfm";
import { parseSessionTitle } from "../fm/session-title";
import { songYears } from "../fm/songs-state";
import { biliVideoUrl, formatClock } from "./trackText";

export const SESSION_PAGE_SIZE = 18;
export const SESSION_SORT_OPTIONS = [
  { id: "newest", label: "最新" },
  { id: "oldest", label: "最早" },
  { id: "songs", label: "歌最多" },
] as const;

export interface SessionFilters {
  q: string;
  members: MemberName[];
  year: string;
  hasSongs: boolean;
  sort: SessionsSort;
}

export function defaultSessionFilters(): SessionFilters {
  return { q: "", members: [], year: "", hasSongs: true, sort: "newest" };
}

export function sessionQuery(filters: SessionFilters, cursor: string | null): SessionsQueryParams {
  return {
    q: filters.q.trim().slice(0, 200),
    year: filters.year ? Number(filters.year) : null,
    members: [...filters.members],
    hasSongs: filters.hasSongs,
    sort: filters.sort,
    cursor,
    limit: SESSION_PAGE_SIZE,
  };
}

export function listSessionYears(currentYear: number) {
  return [{ id: "", label: "全部年份" }, ...songYears(currentYear).map(year => ({ id: String(year), label: `${year} 年` }))];
}

export function groupSessionsByMonth(items: readonly LiveSessionSummaryDTO[]) {
  const groups = new Map<string, LiveSessionSummaryDTO[]>();
  for (const item of items) {
    const month = item.date.slice(0, 7);
    const group = groups.get(month);
    if (group) group.push(item);
    else groups.set(month, [item]);
  }
  return groups;
}

export function sessionMonthLabel(month: string, currentYear: number) {
  const [year, number] = month.split("-").map(Number);
  return year === currentYear ? `${number}月` : `${year}年${number}月`;
}

export function sessionInfo(session: LiveSessionSummaryDTO) {
  const { name, hour, tags } = parseSessionTitle(session.title);
  return {
    name, tags,
    when: hour === null ? session.date : `${session.date} ${String(hour).padStart(2, "0")}:00`,
    duration: session.replayDurationSec ? formatClock(session.replayDurationSec) : "",
    preview: session.previewSongs.slice(0, 4).map(song => song.title).join("、"),
  };
}

/** Use the primary part and the first whole second within its recorded interval. */
export function sessionReplayUrl(session: Pick<LiveSessionDetailDTO, "replaySources" | "replayUrl" | "replayBvid">) {
  const sources = session.replaySources ?? [];
  const source = sources.find(part => part.isPrimary) ?? sources[0];
  if (!source) return session.replayUrl || (session.replayBvid ? biliVideoUrl(session.replayBvid) : null);

  const end = Math.min(source.endMs ?? Infinity, source.durationSec > 0 ? source.durationSec * 1000 : Infinity);
  const start = Math.ceil(source.startMs / 1000);
  const seconds = start * 1000 < end ? start : Math.floor(Math.min(source.startMs, end) / 1000);
  if (!source.url) return biliVideoUrl(source.bvid, source.page, seconds);
  const url = new URL(source.url, "https://www.bilibili.com");
  if (source.page > 1) url.searchParams.set("p", String(source.page));
  if (seconds > 0) url.searchParams.set("t", String(seconds));
  else url.searchParams.delete("t");
  return url.toString();
}
