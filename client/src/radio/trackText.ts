// Words the radio's lists put on a track, and the radio web page's links for copying. Taken from the Asasfans web
// radio (components/fm/music/track-actions.ts and lib/site-paths.ts) so the two read the same.
import { fmWebUrl } from "../fm/api";
import type { PerformanceDTO, PerformanceRemovalDTO, VersionType } from "../fm/asfm";

export type TrackListItem = PerformanceDTO | PerformanceRemovalDTO;

export const VERSION_TYPE_LABELS: Record<VersionType, string> = {
  live_clip: "直播切片",
  live_replay: "录播中截取",
  studio_remix: "录音室精修",
  official_cover: "官方翻唱投稿",
  official_mv: "官方 MV",
  original_recording: "原创曲录音",
};

/** The small tag after a title: only for versions other than a plain live performance. */
export const VERSION_TAGS: Partial<Record<VersionType, string>> = {
  studio_remix: "录音室",
  original_recording: "录音室",
  official_cover: "官方翻唱",
  official_mv: "MV",
};

export function isLiveTrack(item: TrackListItem): item is PerformanceDTO {
  return !("reasonCode" in item);
}

/** Released on QQ 音乐: its date is when it came out. */
export const isRelease = (item: PerformanceDTO) => item.sources.includes("qq_music");

/** A session title without the prefix and the date suffix the uploads carry; the date is shown on its own. */
export function sessionLabel(title: string): string {
  return title
    .replace(/^【直播回放】\s*/, "")
    .replace(/^【[^】]*】\s*\d{4}[.\-/]\d{1,2}[.\-/]\d{1,2}\s*/, "")
    .replace(/\s*\d{4}年\d{1,2}月\d{1,2}日\d{1,2}点场$/, "");
}

export function trackAnchorId(id: string, prefix = "fm-track"): string {
  return `${prefix}-${encodeURIComponent(id)}`;
}

export const fmSessionPath = (id: string) => `/sessions/${encodeURIComponent(id).replaceAll("%3A", ":")}`;
export const fmWorkPath = (id: string) => `/works/${encodeURIComponent(id)}`;
export const fmPlaylistPath = (id: string) => `/playlists/${encodeURIComponent(id)}`;
export const fmMemberPath = (name: string) => `/members/${encodeURIComponent(name)}`;

/** The web radio's page of a track: its place in its session, or its work. */
export function trackWebUrl(item: PerformanceDTO): string {
  return fmWebUrl(item.sessionId ? `${fmSessionPath(item.sessionId)}#${trackAnchorId(item.id)}` : fmWorkPath(item.workId));
}

/** A Bilibili video at a page and a second, for the system browser. */
export function biliVideoUrl(bvid: string, page = 1, startSec = 0): string {
  const params = new URLSearchParams();
  if (page > 1) params.set("p", String(page));
  if (startSec > 0) params.set("t", String(Math.floor(startSec)));
  const query = params.toString();
  return `https://www.bilibili.com/video/${encodeURIComponent(bvid)}${query ? `?${query}` : ""}`;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
