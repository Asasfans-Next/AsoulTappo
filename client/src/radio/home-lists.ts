import { fmCoverUrl, fmFrameUrl } from "../fm/api";
import {
  AUDIO_HEALTH_ALL, AUDIO_HEALTH_REPLAY_ANCHOR, isValidPlayableReplayAnchor,
  type PerformanceDTO, type PlaylistDetailDTO, type PlaylistSummaryDTO, type WorkSummaryDTO,
} from "../fm/asfm";
import { parseSessionTitle } from "../fm/session-title";
import type { RadioDetail } from "./nav";

export const OFFICIAL_PLAYLIST_ID = "official-originals";

export function firstReplayTrackIndex(tracks: readonly PerformanceDTO[]): number {
  const index = tracks.findIndex((track) =>
    ((track.audioHealthMask ?? AUDIO_HEALTH_ALL) & AUDIO_HEALTH_REPLAY_ANCHOR) !== 0
    && track.replayAnchors?.some(isValidPlayableReplayAnchor),
  );
  return Math.max(0, index);
}

// The desktop opens the same detail as the web track link, without its URL fragment.
function trackDetail(track: PerformanceDTO): RadioDetail {
  return track.sessionId ? { kind: "session", id: track.sessionId } : { kind: "work", id: track.workId };
}

interface TodayGroup {
  key: string;
  year: number;
  title: string;
  detail: RadioDetail;
  cover: string | null;
  members: string[];
  items: PerformanceDTO[];
}

export function groupTodayBySession(items: readonly PerformanceDTO[], frames: Readonly<Record<string, string>>): TodayGroup[] {
  const groups = new Map<string, TodayGroup>();
  for (const item of [...items].sort((a, b) => b.year - a.year)) {
    const key = item.sessionId ?? item.date;
    const group = groups.get(key);
    if (group) {
      group.items.push(item);
      for (const member of item.members) if (!group.members.includes(member)) group.members.push(member);
    } else {
      const title = !item.sessionId ? "当天的投稿" : item.replayTitle ? parseSessionTitle(item.replayTitle).name : "这一天的直播";
      groups.set(key, {
        key, year: item.year, title, detail: trackDetail(item),
        cover: item.sessionId && frames[item.sessionId] ? fmFrameUrl(frames[item.sessionId]) : fmCoverUrl(item),
        members: [...item.members], items: [item],
      });
    }
  }
  return [...groups.values()];
}

interface HomeListCard {
  key: string;
  detail: RadioDetail;
  cover: string | null;
  title: string;
  sub: string;
}

interface HomeListGroup {
  id: string;
  label: string;
  cards: HomeListCard[];
}

export function homeListGroups(input: {
  official: PlaylistDetailDTO | null;
  works: readonly WorkSummaryDTO[];
  playlists: readonly PlaylistSummaryDTO[];
}): HomeListGroup[] {
  const groups: HomeListGroup[] = [];
  if (input.official?.items.length) {
    groups.push({
      id: "official", label: "官方曲目",
      cards: input.official.items.map((item) => ({
        key: item.id, detail: trackDetail(item), cover: fmCoverUrl(item), title: item.title, sub: item.members.join("、"),
      })),
    });
  }
  if (input.works.length) {
    groups.push({
      id: "works", label: "唱得最多",
      cards: input.works.map((work) => ({
        key: work.id, detail: { kind: "work", id: work.id }, cover: fmCoverUrl(work), title: work.canonicalTitle,
        sub: [work.originalArtist, `${work.performanceCount} 次演唱`].filter(Boolean).join(" · "),
      })),
    });
  }
  const categories = new Map<string, HomeListCard[]>();
  for (const playlist of input.playlists) {
    const { category, id, coverUrl, title, songCount } = playlist;
    if (category === "情绪电台" || category === "曲风专区") continue;
    const cards = categories.get(category) ?? [];
    cards.push({ key: id, detail: { kind: "playlist", id }, cover: coverUrl, title, sub: `${songCount} 首` });
    categories.set(category, cards);
  }
  for (const [label, cards] of categories) groups.push({ id: `category:${label}`, label, cards });
  return groups;
}
