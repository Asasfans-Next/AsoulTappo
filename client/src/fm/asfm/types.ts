// Vendored from the Asasfans radio (fm/packages/shared), same author.
import type { AnyMemberName, MemberName, ReplayUploaderTier } from "./members";

export const SONG_LANGUAGES = [
  "国语",
  "粤语",
  "日语",
  "英语",
  "韩语",
  "纯音乐",
  "多语",
  "其他",
  "未知",
] as const;
export type SongLanguage = (typeof SONG_LANGUAGES)[number];

export const SONG_GENRES = [
  "流行",
  "抒情情歌",
  "甜美轻快",
  "粤语经典",
  "古风",
  "二次元·ACG",
  "日系流行",
  "欧美流行",
  "韩流·K-Pop",
  "原声·OST",
  "民谣",
  "摇滚",
  "R&B·说唱",
  "舞曲·电音",
  "爵士·蓝调",
  "戏腔·民族",
  "官方原创",
  "同人二创",
  "儿歌·整活",
  "其他",
] as const;
export type SongGenre = (typeof SONG_GENRES)[number];

export const SONG_MOODS = [
  "治愈温暖",
  "元气甜美",
  "伤感催泪",
  "浪漫深情",
  "燃向热血",
  "慵懒氛围",
  "国风雅韵",
  "搞怪整活",
] as const;
export type SongMood = (typeof SONG_MOODS)[number];

export const PLAYLIST_CATEGORIES = [
  "典藏专题",
  "成员声线",
  "黄金搭档",
  "情绪电台",
  "曲风专区",
  "年度编年史",
  "社区精选",
] as const;
export type PlaylistCategory = (typeof PLAYLIST_CATEGORIES)[number];

export type AudioSourceKind = "netease_studio" | "netease" | "bilibili" | "cdn";

export type VerificationState = "verified" | "probable" | "conflict";
export type SingingKind =
  | "unknown"
  | "live_vocal"
  | "half_mic_live"
  | "dance_only"
  | "original_playback"
  | "backing_track";
export type ArtistConfidence = "verified" | "confirmed" | "unverified" | "ambiguous" | "unknown";
export type LyricsAlignmentMethod = "mms_fa" | "vtb_manual" | "netease_ref" | "qq_ref" | "raw" | "mms_fa_relaxed" | "dtw_transfer";
export type AnchorTargetKind =
  | "official_replay"
  | "erchuang_replay"
  | "erchuang_legacy_replay"
  | "fan_archive_replay"
  | "bili_clip";

export interface ReplayAnchorDTO {
  targetKind: AnchorTargetKind;
  targetBvid: string;
  targetPage: number;
  targetCid: number;
  seq: number;
  sourceKind: Extract<AudioSourceKind, "netease" | "bilibili"> | null;
  sourceStartMs: number;
  sourceEndMs: number;
  targetStartMs: number;
  targetEndMs: number;
  confidence: number;
  method: string;
  alternateSourceRange?: boolean;
}

export const VERSION_TYPES = [
  "live_clip",
  "studio_remix",
  "official_cover",
  "official_mv",
  "live_replay",
  "original_recording",
] as const;
export type VersionType = (typeof VERSION_TYPES)[number];

export const SOURCE_KINDS = [
  "asoul_csv",
  "vtb_studio",
  "netease_radio",
  "netease_studio",
  "bili_official",
  "bili_studio",
  "bili_clip",
  "qq_music",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SONG_SORTS = ["newest", "oldest", "hot", "duration"] as const;
export type SongSort = (typeof SONG_SORTS)[number];

export const SONG_SEARCH_SCOPES = ["all", "title", "artist", "stream"] as const;
export type SongSearchScope = (typeof SONG_SEARCH_SCOPES)[number];

export const SONG_QUERY_MAX_LENGTH = 200;
export const SONG_QUERY_MAX_WORDS = 16;

export interface PerformanceDTO {
  /** 按演唱 ID 关联，起止时间是原音源中的位置，切好的 CDN 文件从零播放。 */
  audioCdn?: {
    file: string;
    bitrate: number;
    durationMs?: number;
    sourceId: string;
    page: number;
    startMs: number;
    endMs: number | null;
  };
  id: string;
  workId: string;
  sessionId: string | null;
  title: string;
  rawTitle: string;
  canonicalTitle: string;
  chineseTitle: string | null;
  originalArtist: string | null;
  artistConfidence?: ArtistConfidence;
  language: SongLanguage;
  genre: SongGenre;
  mood: string;
  isOriginal: boolean;
  date: string;
  year: number;
  monthDay: string;
  members: MemberName[];
  isSolo: boolean;
  hasGraduatedMember: boolean;
  durationMs: number;
  status: string;
  versionType: VersionType;
  isStudioMastered: boolean;
  neteaseSongId: string | null;
  neteaseProgramId: string | null;
  neteaseRadioId: string | null;
  studioNeteaseSongId: string | null;
  biliBvid: string | null;
  biliPage: number;
  biliStartSec: number;
  biliEndSec: number | null;
  // Omitted uses biliBvid, null disables video.
  videoBvid?: string | null;
  neteaseStartSec?: number;
  neteaseEndSec?: number | null;
  biliTitle: string | null;
  biliAuthor: string | null;
  biliViews: number;
  biliFavorites: number;
  replayBvid: string | null;
  replayTitle: string | null;
  coverUrl: string | null;
  frame: string | null;
  hasAudio: boolean;
  hasBiliVideo: boolean;
  hasLyrics: boolean;
  sources: SourceKind[];
  notes: string;
  popularityScore: number;
  workPerformanceCount?: number;
  verificationState?: VerificationState;
  singingKind?: SingingKind;
  vocalConfidence?: number | null;
  memberConfidence?: number | null;
  audioHealthMask?: number;
  playableCheckedAt?: string | null;
  sessionTrackOrder?: number | null;
  replayAnchors?: ReplayAnchorDTO[];
}

export interface PerformanceSourceDTO {
  sourceKind: SourceKind;
  sourceId: string;
  url: string;
  title: string;
  author: string | null;
  extra: Record<string, unknown>;
}

export interface PerformanceDetailDTO extends PerformanceDTO {
  sourceRecords: PerformanceSourceDTO[];
  siblingPerformances: PerformanceDTO[];
  verificationEvidence?: Record<string, unknown> | null;
}

export const PERFORMANCE_REMOVAL_REASON_LABELS = {
  graduated_member_performance: "毕业成员的演唱",
  dance_only: "只放音乐的舞蹈",
  youdian_yisi: "有点宜思来源",
  fan_radio_only: "仅粉丝电台来源",
  manual: "人工核定移除",
  performer_unconfirmed: "演唱者未确认",
  not_single_performance: "非单首演唱条目",
  member_scope_excluded: "按成员收录范围筛除",
  unclassified: "原因待核实",
} as const;

export type PerformanceRemovalReason = keyof typeof PERFORMANCE_REMOVAL_REASON_LABELS;

export interface PerformanceRemovalDTO {
  id: string;
  title: string;
  members: AnyMemberName[];
  date: string;
  reasonCode: PerformanceRemovalReason;
  reason: string;
}

export interface SongsLookupResponse {
  performances: Record<string, PerformanceDTO>;
  removed: Record<string, PerformanceRemovalDTO>;
}

/** What a video is in the catalog: performances cut from it, or sessions it is the recording of. */
export interface SongsByBvidResponse {
  performances: PerformanceDTO[];
  sessions: Pick<LiveSessionSummaryDTO, "id" | "date" | "title" | "songCount">[];
}

export interface SongsQueryParams {
  q?: string;
  scope?: SongSearchScope;
  members?: MemberName[];
  memberMode?: "any" | "all";
  includeGraduated?: boolean;
  year?: number | null;
  language?: SongLanguage | null;
  genre?: SongGenre | null;
  mood?: SongMood | null;
  versionType?: VersionType | null;
  source?: SourceKind | null;
  /** Leaves out original recordings, as a member's count of performances does. */
  performancesOnly?: boolean;
  playableOnly?: boolean;
  studioOnly?: boolean;
  hasBiliOnly?: boolean;
  hasLyricsOnly?: boolean;
  soloOnly?: boolean;
  chorusOnly?: boolean;
  sort?: SongSort;
  limit?: number;
  cursor?: string | null;
}

export type SongsSessionDTO = Pick<LiveSessionSummaryDTO,
  "id" | "date" | "title" | "hostMember" | "members" | "replayBvid" | "replayUrl" | "replayCover" | "frame" | "eventTag" | "songCount">;

export interface SongsSearchResponse {
  items: PerformanceDTO[];
  total: number;
  nextCursor: string | null;
  sessions: Record<string, SongsSessionDTO>;
}

export interface SongsFacetsResponse {
  total: number;
  playableTotal: number;
  studioTotal: number;
  biliLinkedTotal: number;
  lyricsTotal: number;
  worksTotal: number;
  sessionsTotal: number;
  byMember: Record<string, number>;
  byYear: Array<{ year: number; count: number }>;
  byLanguage: Record<string, number>;
  byGenre: Record<string, number>;
  byMood?: Record<string, number>;
  byVersionType: Record<string, number>;
  bySource: Record<string, number>;
}

export type SongsFacetsQueryParams = Omit<SongsQueryParams, "sort" | "limit" | "cursor">;

export interface SongPicksQueryParams {
  mood?: SongMood;
  genre?: SongGenre;
  batch?: number;
  limit?: number;
}

export interface SongPicksResponse {
  date: string;
  batch: number;
  items: PerformanceDTO[];
  sessions: Record<string, SongsSessionDTO>;
}

export interface WorkSummaryDTO {
  id: string;
  canonicalTitle: string;
  chineseTitle: string | null;
  originalArtist: string | null;
  aliases: string[];
  language: SongLanguage;
  genre: SongGenre;
  mood: string;
  isOriginal: boolean;
  performanceCount: number;
  firstDate: string | null;
  lastDate: string | null;
  members: MemberName[];
  hasAudio: boolean;
  hasStudio: boolean;
  hasLyrics: boolean;
  latestPerformanceId: string | null;
  coverUrl?: string | null;
  frame?: string | null;
  authoritySource?: string;
  authorityMusicId?: string | null;
  artistConfidence?: ArtistConfidence;
}

export interface WorkDetailDTO extends WorkSummaryDTO {
  performances: PerformanceDTO[];
  adaptedFromArtist: string | null;
}

export interface WorksListResponse {
  items: WorkSummaryDTO[];
  total: number;
  nextCursor: string | null;
}

export interface LiveSessionSummaryDTO {
  id: string;
  date: string;
  year: number;
  monthDay: string;
  title: string;
  hostMember: string | null;
  members: MemberName[];
  replayBvid: string | null;
  replayUrl: string | null;
  replayCover: string | null;
  frame: string | null;
  replayDurationSec: number | null;
  eventTag: string;
  songCount: number;
  previewSongs: Array<{
    id: string;
    title: string;
    members: MemberName[];
    verificationState?: VerificationState;
    durationMs: number;
    hasAudio: boolean;
  }>;
}

export interface MemberSummaryDTO {
  name: MemberName;
  englishName: string;
  biliUid: string;
  avatarUrl: string;
  performanceCount: number;
  workCount: number;
  sessionCount: number;
  firstDate: string | null;
  lastDate: string | null;
  soloCount: number;
}

export interface MemberWorkSummaryDTO extends WorkSummaryDTO {
  memberPerformanceCount: number;
  memberLatestPerformanceId: string;
  memberPreferredPerformanceId?: string;
}

export interface MemberDetailDTO extends MemberSummaryDTO {
  byYear: Array<{ year: number; count: number }>;
  topWorks: MemberWorkSummaryDTO[];
  collaborations: Array<{ name: MemberName; count: number }>;
  recentSessions: LiveSessionSummaryDTO[];
  originalWorks: WorkSummaryDTO[];
}

export interface SessionReplaySourceDTO {
  bvid: string;
  page: number;
  cid: number | null;
  partTitle: string | null;
  startMs: number;
  endMs: number | null;
  // Add this offset to source time to obtain the primary replay time.
  alignedOffsetMs: number | null;
  alignedIntervals?: Array<{
    sourceStartMs: number;
    sourceEndMs: number;
    offsetMs: number;
  }>;
  uploaderMid: string;
  uploaderName: string;
  tier: ReplayUploaderTier;
  isPrimary: boolean;
  title: string;
  durationSec: number;
  pageCount: number;
  coverUrl: string | null;
  url: string;
}

export interface UnidentifiedSegmentDTO {
  id: string;
  sessionId: string;
  bvid: string;
  page: number;
  cid: number;
  startMs: number;
  endMs: number;
  singingKind: SingingKind;
  members: MemberName[];
  confidence: number;
  transcriptExcerpt: string | null;
  bestGuessTitle: string | null;
}

export interface CoverageYearDTO {
  year: number;
  calendarSessions: number | null;
  sessionsMissingAudio: number | null;
  calendarSessionsScanned?: number | null;
  sessions: number;
  sessionsWithReplay: number;
  sessionsScanned: number;
  singingSegments: number;
  identifiedSegments: number;
  unidentifiedSegments: number;
}

export interface LiveSessionDetailDTO extends LiveSessionSummaryDTO {
  performances: PerformanceDTO[];
  replaySources?: SessionReplaySourceDTO[];
  unidentifiedSegments?: UnidentifiedSegmentDTO[];
}

export interface SessionsListResponse {
  items: LiveSessionSummaryDTO[];
  total: number;
  nextCursor: string | null;
}

export interface OnThisDayResponse {
  monthDay: string;
  total: number;
  items: PerformanceDTO[];
  sessionFrames: Record<string, string>;
}

export interface PlaylistSummaryDTO {
  id: string;
  title: string;
  description: string;
  category: string;
  coverUrl: string | null;
  songCount: number;
  totalDurationMs: number;
}

export interface PlaylistDetailDTO extends PlaylistSummaryDTO {
  items: PerformanceDTO[];
}

export interface SiteStatsResponse {
  generatedAt: string | null;
  totals: {
    performances: number;
    works: number;
    sessions: number;
    playableAudio: number;
    studioMastered: number;
    biliCutLinked: number;
    replayLinked: number;
    lyricsCount: number;
    llmCleanedWorks: number;
  };
  byYear: Array<{ year: number; performances: number; sessions: number; uniqueWorks: number }>;
  byMember: Array<{ member: MemberName; total: number; solo: number; chorus: number }>;
  byLanguage: Array<{ language: string; count: number }>;
  byGenre: Array<{ genre: string; count: number }>;
  byMood?: Array<{ mood: string; count: number }>;
  bySource: Array<{ source: string; count: number }>;
  topWorks: WorkSummaryDTO[];
  topCollaborations: Array<{ pair: string; members: MemberName[]; count: number }>;
  coverageByYear?: CoverageYearDTO[];
}

export interface NetEaseStreamDTO {
  songId: string;
  url: string;
  proxyUrl: string;
  gain: number;
  br: number;
  type: string;
  expiresAt: string;
}

export interface BiliAudioStreamDTO {
  bvid: string;
  cid: number;
  page: number;
  proxyUrl: string;
  mimeType: string;
  codecs: string;
  bandwidth: number;
  durationSec: number;
  coverUrl: string | null;
  expiresAt: string;
}

/** Milliseconds relative to the time-sorted LRC line, before playback source offsets. */
export interface WordTiming {
  method: "yrc" | "krc" | "qrc" | "mms";
  words: [text: string, startMs: number, durationMs: number][];
}

export interface LyricsResponseDTO {
  wordTimings?: Record<number, WordTiming>;
  performanceId: string;
  workId: string;
  lrcText: string | null;
  source: string | null;
  audioSourceKind?: AudioSourceKind | "any";
  alignmentMethod?: LyricsAlignmentMethod;
  alignmentScore?: number | null;
  hasLiveTimeline?: boolean;
  sourceOffsets?: Partial<Record<AudioSourceKind, number>>;
}
