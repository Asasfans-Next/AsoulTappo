import {
  MEMBER_NAMES,
  type MemberName,
  SONG_GENRES,
  SONG_LANGUAGES,
  SONG_MOODS,
  SONG_QUERY_MAX_LENGTH,
  SONG_QUERY_MAX_WORDS,
  SONG_SEARCH_SCOPES,
  SONG_SORTS,
  SOURCE_KINDS,
  type SongGenre,
  type SongLanguage,
  type SongMood,
  type SongSearchScope,
  type SongSort,
  type SongsFacetsQueryParams,
  type SongsQueryParams,
  type SourceKind,
  VERSION_TYPES,
  type VersionType,
} from "./asfm";

export const DEFAULT_PAGE_LIMIT = 50;

const FIRST_SONG_YEAR = 2020;

export function songYears(currentYear: number): number[] {
  return Array.from({ length: currentYear - FIRST_SONG_YEAR + 1 }, (_, index) => currentYear - index);
}

export const FILTER_LANGUAGES: readonly SongLanguage[] = ["国语", "英语", "日语", "粤语", "韩语"];

export function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

export const ORDERED_MEMBERS: readonly MemberName[] = ["嘉然", "贝拉", "乃琳", "心宜", "思诺"];

export type SongsSort = SongSort;

export const SONG_SORT_OPTIONS: readonly { value: SongsSort; label: string }[] = [
  { value: "newest", label: "最新" },
  { value: "oldest", label: "最早" },
  { value: "hot", label: "最热" },
  { value: "duration", label: "最长" },
];

export const SEARCH_SCOPE_OPTIONS: readonly { value: SongSearchScope; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "title", label: "歌名" },
  { value: "artist", label: "原唱" },
  { value: "stream", label: "场次" },
];

export const VERSION_TYPE_LABELS: Record<VersionType, string> = {
  live_clip: "直播切片",
  live_replay: "录播中截取",
  studio_remix: "录音室精修",
  official_cover: "官方翻唱投稿",
  official_mv: "官方 MV",
  original_recording: "原创曲录音",
};

export const FILTER_VERSION_TYPES: readonly VersionType[] = [
  "live_clip",
  "live_replay",
  "studio_remix",
  "official_cover",
  "official_mv",
  "original_recording",
];

export type SingingFilter = "any" | "solo" | "chorus";

export const SOURCE_KIND_LABELS: Record<SourceKind, string> = {
  asoul_csv: "曲库档案",
  vtb_studio: "VTB-STUDIO",
  netease_radio: "网易云电台",
  netease_studio: "网易云精修",
  bili_official: "B 站官方",
  bili_studio: "B 站工作室",
  bili_clip: "B 站切片",
  qq_music: "QQ 音乐",
};

export interface SongsFilterState {
  q: string;
  scope: SongSearchScope;
  members: MemberName[];
  memberMode: "any" | "all";
  year: number | null;
  language: SongLanguage | null;
  genre: SongGenre | null;
  mood: SongMood | null;
  singing: SingingFilter;
  versionType: VersionType | null;
  hasLyricsOnly: boolean;
  studioOnly: boolean;
  playableOnly: boolean;
  hasBiliOnly: boolean;
  hideGraduated: boolean;
  source: SourceKind | null;
  sort: SongsSort;
}

export const DEFAULT_SONGS_FILTER: SongsFilterState = {
  q: "",
  scope: "all",
  members: [],
  memberMode: "any",
  year: null,
  language: null,
  genre: null,
  mood: null,
  singing: "any",
  versionType: null,
  hasLyricsOnly: false,
  studioOnly: false,
  playableOnly: false,
  hasBiliOnly: false,
  hideGraduated: false,
  source: null,
  sort: "newest",
};

function parseBool(value: string | null): boolean {
  if (value === null) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

function parseYear(value: string | null): number | null {
  if (!value || !/^\d{4}$/.test(value.trim())) return null;
  const year = Number(value.trim());
  return year >= 2020 && year <= 2030 ? year : null;
}

function parseMembers(params: URLSearchParams): MemberName[] {
  const seen = new Set<MemberName>();
  for (const chunk of params.getAll("members")) {
    for (const part of chunk.split(",")) {
      const name = MEMBER_NAMES.find((member) => member === part.trim());
      if (name) seen.add(name);
    }
  }
  return ORDERED_MEMBERS.filter((name) => seen.has(name));
}

function parseChoice<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.find((item) => item === value) ?? null;
}

export const SONG_FILTER_PARAM_KEYS = [
  "q",
  "scope",
  "members",
  "memberMode",
  "year",
  "language",
  "genre",
  "mood",
  "soloOnly",
  "chorusOnly",
  "versionType",
  "hasLyricsOnly",
  "studioOnly",
  "playableOnly",
  "hasBiliOnly",
  "includeGraduated",
  "source",
  "sort",
] as const;

export function parseSongsSearchParams(params: URLSearchParams): SongsFilterState {
  const solo = parseBool(params.get("soloOnly"));
  const chorus = parseBool(params.get("chorusOnly"));
  return {
    q: [...(params.get("q") ?? "").trim()].slice(0, SONG_QUERY_MAX_LENGTH).join(""),
    scope: parseChoice(params.get("scope"), SONG_SEARCH_SCOPES) ?? "all",
    members: parseMembers(params),
    memberMode: params.get("memberMode") === "all" ? "all" : "any",
    year: parseYear(params.get("year")),
    language: parseChoice(params.get("language"), SONG_LANGUAGES),
    genre: parseChoice(params.get("genre"), SONG_GENRES),
    mood: parseChoice(params.get("mood"), SONG_MOODS),
    singing: solo && !chorus ? "solo" : chorus && !solo ? "chorus" : "any",
    versionType: parseChoice(params.get("versionType"), VERSION_TYPES),
    hasLyricsOnly: parseBool(params.get("hasLyricsOnly")),
    studioOnly: parseBool(params.get("studioOnly")),
    playableOnly: parseBool(params.get("playableOnly")),
    hasBiliOnly: parseBool(params.get("hasBiliOnly")),
    hideGraduated: params.get("includeGraduated") === "false",
    source: parseChoice(params.get("source"), SOURCE_KINDS),
    sort: parseChoice(params.get("sort"), SONG_SORTS) ?? "newest",
  };
}

export function serializeSongsSearchParams(state: SongsFilterState): URLSearchParams {
  const params = new URLSearchParams();
  const q = state.q.trim();
  if (q) params.set("q", q);
  if (state.scope !== "all") params.set("scope", state.scope);
  if (state.members.length > 0) params.set("members", state.members.join(","));
  if (state.members.length > 1 && state.memberMode === "all") params.set("memberMode", "all");
  if (state.year != null) params.set("year", String(state.year));
  if (state.language) params.set("language", state.language);
  if (state.genre) params.set("genre", state.genre);
  if (state.mood) params.set("mood", state.mood);
  if (state.singing === "solo") params.set("soloOnly", "true");
  if (state.singing === "chorus") params.set("chorusOnly", "true");
  if (state.versionType) params.set("versionType", state.versionType);
  if (state.hasLyricsOnly) params.set("hasLyricsOnly", "true");
  if (state.studioOnly) params.set("studioOnly", "true");
  if (state.playableOnly) params.set("playableOnly", "true");
  if (state.hasBiliOnly) params.set("hasBiliOnly", "true");
  if (state.hideGraduated) params.set("includeGraduated", "false");
  if (state.source) params.set("source", state.source);
  if (state.sort !== "newest") params.set("sort", state.sort);
  return params;
}

export function limitSongQuery(q: string): string {
  const words = q.trim().match(new RegExp(`^\\S+(?:\\s+\\S+){0,${SONG_QUERY_MAX_WORDS - 1}}`))?.[0] ?? "";
  return [...words].slice(0, SONG_QUERY_MAX_LENGTH).join("");
}

export function toSongsQueryParams(
  state: SongsFilterState,
  extra: { limit?: number; cursor?: string | null } = {},
): SongsQueryParams {
  const q = limitSongQuery(state.q);
  return {
    q: q || undefined,
    scope: q && state.scope !== "all" ? state.scope : undefined,
    members: state.members.length > 0 ? state.members : undefined,
    memberMode: state.members.length > 1 ? state.memberMode : undefined,
    year: state.year ?? undefined,
    language: state.language ?? undefined,
    genre: state.genre ?? undefined,
    mood: state.mood ?? undefined,
    soloOnly: state.singing === "solo" || undefined,
    chorusOnly: state.singing === "chorus" || undefined,
    versionType: state.versionType ?? undefined,
    hasLyricsOnly: state.hasLyricsOnly || undefined,
    studioOnly: state.studioOnly || undefined,
    playableOnly: state.playableOnly || undefined,
    hasBiliOnly: state.hasBiliOnly || undefined,
    includeGraduated: state.hideGraduated ? false : undefined,
    source: state.source ?? undefined,
    sort: state.sort,
    limit: extra.limit ?? DEFAULT_PAGE_LIMIT,
    cursor: extra.cursor ?? undefined,
  };
}

export function toSongsFacetsQueryParams(state: SongsFilterState): SongsFacetsQueryParams {
  const { sort: _sort, limit: _limit, cursor: _cursor, ...filters } = toSongsQueryParams(state);
  return filters;
}

export function songsFacetsKey(state: SongsFilterState): string {
  return JSON.stringify(toSongsFacetsQueryParams(state));
}

export function songsPath(state: SongsFilterState): string {
  const query = serializeSongsSearchParams(state).toString();
  return query ? `/songs?${query}` : "/songs";
}

export function countActiveFilters(state: SongsFilterState): number {
  let count = state.members.length;
  if (state.year != null) count += 1;
  if (state.language) count += 1;
  if (state.genre) count += 1;
  if (state.mood) count += 1;
  if (state.singing !== "any") count += 1;
  if (state.versionType) count += 1;
  if (state.hasLyricsOnly) count += 1;
  if (state.studioOnly) count += 1;
  if (state.playableOnly) count += 1;
  if (state.hasBiliOnly) count += 1;
  if (state.hideGraduated) count += 1;
  if (state.source) count += 1;
  if (state.members.length > 1 && state.memberMode === "all") count += 1;
  return count;
}

export function formatNumber(value: number): string {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)).toLocaleString("zh-CN") : "0";
}

export function formatTotalDuration(totalMs: number): string {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return "";
  const minutes = Math.round(totalMs / 60000);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

export function bilibiliVideoExternalUrl(bvid: string, page = 1, startSec = 0): string {
  const params = new URLSearchParams();
  if (page > 1) params.set("p", String(page));
  if (startSec > 0) params.set("t", String(Math.floor(startSec)));
  const qs = params.toString();
  return `https://www.bilibili.com/video/${encodeURIComponent(bvid)}${qs ? `?${qs}` : ""}`;
}
