import { reactive } from "vue";
import { ApiError, apiErrorFields, FmUnavailableError } from "./api-core";
import type {
  BiliAudioStreamDTO,
  LiveSessionDetailDTO,
  LiveSessionSummaryDTO,
  LyricsResponseDTO,
  MemberDetailDTO,
  MemberName,
  MemberSummaryDTO,
  NetEaseStreamDTO,
  OnThisDayResponse,
  PerformanceDetailDTO,
  PlaylistDetailDTO,
  PlaylistSummaryDTO,
  SessionsListResponse,
  SiteStatsResponse,
  SongGenre,
  SongLanguage,
  SongMood,
  SongPicksQueryParams,
  SongPicksResponse,
  SongsByBvidResponse,
  SongsFacetsQueryParams,
  SongsFacetsResponse,
  SongsLookupResponse,
  SongsQueryParams,
  SongsSearchResponse,
  WorkDetailDTO,
  WorksListResponse,
} from "./asfm";
import { framePath } from "./asfm";

export { FmUnavailableError };

export const fmCatalog = reactive<{ base: string | null }>({ base: null });

export function setFmApiBase(base: string | null): void {
  fmCatalog.base = base?.replace(/\/+$/, "") || null;
}

export function resolveFmApiBase(): string | null {
  return fmCatalog.base;
}

function apiBase(): string {
  if (!fmCatalog.base) throw new FmUnavailableError();
  return fmCatalog.base;
}

export function fmWebUrl(path: string): string {
  const root = apiBase().replace(/\/api$/, "");
  const relative = path.replace(/^\/fm(?=\/|$|[?#])/, "").replace(/^\/+/, "");
  return relative ? root + "/" + relative : root;
}

export function fmFrameUrl(frame: string): string {
  return `https://dl.len5010.top/fm${framePath(frame)}`;
}

export function sessionCoverUrl(session: Pick<LiveSessionSummaryDTO, "frame" | "replayCover">): string | null {
  return session.frame ? fmFrameUrl(session.frame) : session.replayCover;
}

export function fmCoverUrl(item: { frame?: string | null; coverUrl?: string | null }): string | null {
  return item.frame ? fmFrameUrl(item.frame) : item.coverUrl ?? null;
}

export interface FmRequestOptions {
  signal?: AbortSignal;
}

export type WorksSort = "count" | "latest" | "title";

export interface WorksQueryParams {
  q?: string;
  language?: SongLanguage | null;
  genre?: SongGenre | null;
  mood?: SongMood | null;
  member?: MemberName | null;
  members?: readonly MemberName[];
  original?: boolean;
  studio?: boolean;
  sort?: WorksSort;
  limit?: number;
  cursor?: string | null;
}

export type SessionsSort = "newest" | "oldest" | "songs";

export interface SessionsQueryParams {
  year?: number | null;
  member?: MemberName | null;
  members?: readonly MemberName[];
  eventTag?: string | null;
  q?: string;
  hasSongs?: boolean;
  sort?: SessionsSort;
  limit?: number;
  cursor?: string | null;
}

async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${apiBase()}${path}`, { signal, credentials: "omit" });
  if (!response.ok) {
    const fields = apiErrorFields(await response.json().catch(() => null));
    throw new ApiError(fields.message ?? `电台接口 ${path} 返回 HTTP ${response.status}`, response.status, fields.code);
  }
  return (await response.json()) as T;
}

function withQuery(path: string, query: URLSearchParams): string {
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

function songFilterQuery(params: SongsFacetsQueryParams): URLSearchParams {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.scope) query.set("scope", params.scope);
  if (params.members && params.members.length > 0) query.set("members", [...new Set(params.members)].join(","));
  if (params.memberMode) query.set("memberMode", params.memberMode);
  if (params.year != null) query.set("year", String(params.year));
  if (params.language) query.set("language", params.language);
  if (params.genre) query.set("genre", params.genre);
  if (params.mood) query.set("mood", params.mood);
  if (params.versionType) query.set("versionType", params.versionType);
  if (params.source) query.set("source", params.source);
  if (params.performancesOnly) query.set("performancesOnly", "true");
  if (params.playableOnly) query.set("playableOnly", "true");
  if (params.studioOnly) query.set("studioOnly", "true");
  if (params.hasBiliOnly) query.set("hasBiliOnly", "true");
  if (params.hasLyricsOnly) query.set("hasLyricsOnly", "true");
  if (params.soloOnly) query.set("soloOnly", "true");
  if (params.chorusOnly) query.set("chorusOnly", "true");
  if (params.includeGraduated === false) query.set("includeGraduated", "false");
  return query;
}

export function fetchSongQueue(params: SongsQueryParams): Promise<{ ids: string[] }> {
  const query = songFilterQuery(params);
  if (params.sort) query.set("sort", params.sort);
  return requestJson(withQuery("/songs/queue", query));
}

export function fetchSongs(params: SongsQueryParams = {}, opts: FmRequestOptions = {}): Promise<SongsSearchResponse> {
  const query = songFilterQuery(params);
  if (params.sort) query.set("sort", params.sort);
  if (params.limit != null) query.set("limit", String(params.limit));
  if (params.cursor) query.set("cursor", params.cursor);
  return requestJson(withQuery("/songs", query), opts.signal);
}

export function fetchSongFacets(params: SongsFacetsQueryParams = {}, opts: FmRequestOptions = {}): Promise<SongsFacetsResponse> {
  return requestJson(withQuery("/songs/facets", songFilterQuery(params)), opts.signal);
}

export function fetchSongPicks(params: SongPicksQueryParams = {}, opts: FmRequestOptions = {}): Promise<SongPicksResponse> {
  const query = new URLSearchParams();
  if (params.mood) query.set("mood", params.mood);
  if (params.genre) query.set("genre", params.genre);
  if (params.batch != null) query.set("batch", String(params.batch));
  if (params.limit != null) query.set("limit", String(params.limit));
  return requestJson(withQuery("/songs/picks", query), opts.signal);
}

export function fetchSongDetail(id: string, opts: FmRequestOptions = {}): Promise<PerformanceDetailDTO> {
  return requestJson(`/songs/${encodeURIComponent(id)}`, opts.signal);
}

export function lookupSongs(ids: readonly string[], opts: FmRequestOptions = {}): Promise<SongsLookupResponse> {
  const query = new URLSearchParams();
  for (const id of ids) query.append("ids", id);
  return requestJson(withQuery("/songs/lookup", query), opts.signal);
}

export function fetchSongsByBvid(bvid: string, opts: FmRequestOptions = {}): Promise<SongsByBvidResponse> {
  return requestJson(`/songs/by-bvid/${encodeURIComponent(bvid)}`, opts.signal);
}

export function fetchOnThisDay(params: { monthDay?: string; limit?: number } = {}, opts: FmRequestOptions = {}): Promise<OnThisDayResponse> {
  const query = new URLSearchParams();
  if (params.monthDay) query.set("monthDay", params.monthDay);
  if (params.limit != null) query.set("limit", String(params.limit));
  return requestJson(withQuery("/on-this-day", query), opts.signal);
}

export function fetchWorks(params: WorksQueryParams = {}, opts: FmRequestOptions = {}): Promise<WorksListResponse> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.language) query.set("language", params.language);
  if (params.genre) query.set("genre", params.genre);
  if (params.mood) query.set("mood", params.mood);
  if (params.member) query.set("member", params.member);
  if (params.members?.length) query.set("members", params.members.join(","));
  if (params.original !== undefined) query.set("original", String(params.original));
  if (params.studio !== undefined) query.set("studio", String(params.studio));
  if (params.sort) query.set("sort", params.sort);
  if (params.limit != null) query.set("limit", String(params.limit));
  if (params.cursor) query.set("cursor", params.cursor);
  return requestJson(withQuery("/works", query), opts.signal);
}

export function fetchWorkDetail(id: string, opts: FmRequestOptions = {}): Promise<WorkDetailDTO> {
  return requestJson(`/works/${encodeURIComponent(id)}`, opts.signal);
}

export function fetchSessions(params: SessionsQueryParams = {}, opts: FmRequestOptions = {}): Promise<SessionsListResponse> {
  const query = new URLSearchParams();
  if (params.year != null) query.set("year", String(params.year));
  if (params.member) query.set("member", params.member);
  if (params.members?.length) query.set("members", params.members.join(","));
  if (params.eventTag) query.set("eventTag", params.eventTag);
  if (params.q) query.set("q", params.q);
  if (params.hasSongs !== undefined) query.set("hasSongs", params.hasSongs ? "true" : "false");
  if (params.sort) query.set("sort", params.sort);
  if (params.limit != null) query.set("limit", String(params.limit));
  if (params.cursor) query.set("cursor", params.cursor);
  return requestJson(withQuery("/sessions", query), opts.signal);
}

export function fetchSessionDetail(idOrDate: string, opts: FmRequestOptions = {}): Promise<LiveSessionDetailDTO> {
  return requestJson(`/sessions/${encodeURIComponent(idOrDate)}`, opts.signal);
}

export function fetchMembers(opts: FmRequestOptions = {}): Promise<MemberSummaryDTO[]> {
  return requestJson("/members", opts.signal);
}

export function fetchMemberDetail(name: string, opts: FmRequestOptions = {}): Promise<MemberDetailDTO> {
  return requestJson(`/members/${encodeURIComponent(name)}`, opts.signal);
}

export function fetchSiteStats(year: number | null = null, opts: FmRequestOptions = {}): Promise<SiteStatsResponse> {
  const query = new URLSearchParams();
  if (year != null) query.set("year", String(year));
  return requestJson(withQuery("/stats", query), opts.signal);
}

export async function fetchPlaylists(opts: FmRequestOptions = {}): Promise<PlaylistSummaryDTO[]> {
  return requestJson("/playlists", opts.signal);
}

export function fetchPlaylistDetail(id: string, opts: FmRequestOptions = {}): Promise<PlaylistDetailDTO> {
  return requestJson(`/playlists/${encodeURIComponent(id)}`, opts.signal);
}

export function fetchLyrics(performanceId: string, source: string | null = null, opts: FmRequestOptions = {}): Promise<LyricsResponseDTO> {
  const query = new URLSearchParams();
  if (source) query.set("source", source);
  return requestJson(withQuery(`/lyrics/${encodeURIComponent(performanceId)}`, query), opts.signal);
}

export function fetchNetEaseStream(songId: string, opts: FmRequestOptions = {}): Promise<NetEaseStreamDTO> {
  return requestJson(`/stream/netease/${encodeURIComponent(songId)}`, opts.signal);
}

/** Keep the signed query intact. Older catalogs may only return a proxy path. */
export function neteaseCdnUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !url.hostname.endsWith(".music.126.net")) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function neteaseAudioProxyUrl(songId: string): string {
  return `${apiBase()}/stream/netease/${encodeURIComponent(songId)}/audio`;
}

function pageQuery(page: number): string {
  return page > 1 ? `?page=${page}` : "";
}

export function fetchBiliAudioStream(bvid: string, page = 1, opts: FmRequestOptions = {}): Promise<BiliAudioStreamDTO> {
  return requestJson(`/stream/bilibili/${encodeURIComponent(bvid)}${pageQuery(page)}`, opts.signal);
}

export function biliAudioProxyUrl(bvid: string, page = 1): string {
  return `${apiBase()}/stream/bilibili/${encodeURIComponent(bvid)}/audio${pageQuery(page)}`;
}
