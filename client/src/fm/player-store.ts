import { fetchSongQueue, lookupSongs } from "./api";
import {
  AUDIO_HEALTH_ALL,
  AUDIO_HEALTH_BILI_CLIP,
  AUDIO_HEALTH_NETEASE,
  AUDIO_HEALTH_REPLAY_ANCHOR,
  AUDIO_HEALTH_STUDIO,
  formatPerformanceMembers,
  isPerformanceAudioPlayable,
  isValidPlayableReplayAnchor,
  type AudioSourceKind,
  type PerformanceDTO,
  type ReplayAnchorDTO,
  type SongsQueryParams,
} from "./asfm";
import { reactive, shallowRef } from "vue";
import { preferredSourceOrder } from "./source-preference";

import { fmNotify as reportCatalogError } from "./notify";

export type PlayMode = "list" | "repeat-one" | "shuffle";

// Replay queues try the session recording before the configured source order.
export type PlayFrom = "auto" | "replay";

export interface PlayOptions {
  from?: PlayFrom;
}

export interface BilibiliPlaybackSegment {
  bvid: string;
  page: number;
  startSec: number;
  endSec: number | null;
  targetKey: string;
  anchor?: ReplayAnchorDTO;
}

export type AudioPlaybackTarget =
  | { kind: "cdn"; targetKey: "cdn"; songId: string; file: string; startSec: 0; endSec: null }
  | {
      kind: "netease_studio" | "netease";
      targetKey: "netease_studio" | "netease" | "cdn";
      songId: string;
      startSec: number;
      endSec: number | null;
    }
  | {
      kind: "bilibili";
      targetKey: string;
      bvid: string;
      page: number;
      startSec: number;
      endSec: number | null;
      segments: readonly BilibiliPlaybackSegment[];
    };

export interface BiliModalTarget {
  bvid: string;
  page?: number | null;
  startSec?: number | null;
  endSec?: number | null;
  title: string;
  subtitle?: string;
  sourceLabel?: string;
}

export interface PlayerState {
  queue: PerformanceDTO[];
  currentIndex: number;
  playedTrackIds: string[];
  isPlaying: boolean;
  isLoading: boolean;
  durationSec: number;
  volume: number;
  muted: boolean;
  playMode: PlayMode;
  playFrom: PlayFrom;
  activeAudioSource: AudioSourceKind | null;
  preferredAudioSource: "auto" | AudioSourceKind;
  preferredAudioTargetKey: string | null;
  failedAudioTargets: string[];
  loudnessEnabled: boolean;
  liveLoudnessGainDb: number;
  measuredLoudnessDb: number | null;
  gainDb: number;
  bitrate: number | null;
  error: string | null;
  lyricsOpen: boolean;
  queueOpen: boolean;
  biliModal: BiliModalTarget | null;
}

const STORAGE_KEY = "asoultappo.fm.player.v1";
const MAX_PERSISTED_QUEUE_LENGTH = 200;
const VALID_PLAY_MODES = new Set<PlayMode>(["list", "repeat-one", "shuffle"]);

interface PersistedPlayerPayload {
  volume?: unknown;
  muted?: unknown;
  playMode?: unknown;
  playFrom?: unknown;
  loudnessEnabled?: unknown;
  queue?: unknown;
  currentIndex?: unknown;
  playedTrackIds?: unknown;
  currentTimeSec?: unknown;
  audioTargetKey?: unknown;
}

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0.8;
  return Math.max(0, Math.min(1, volume));
}

const EMPTY_EXCLUDED_TARGETS: ReadonlySet<string> = new Set();

function hasAudioHealthBit(perf: Pick<PerformanceDTO, "audioHealthMask">, bit: number): boolean {
  const mask =
    typeof perf.audioHealthMask === "number" && Number.isFinite(perf.audioHealthMask)
      ? perf.audioHealthMask
      : AUDIO_HEALTH_ALL;
  return (mask & bit) !== 0;
}

function replayAnchorKindRank(kind: ReplayAnchorDTO["targetKind"]): number {
  if (kind === "official_replay") return 0;
  if (kind === "erchuang_replay") return 1;
  if (kind === "erchuang_legacy_replay") return 2;
  if (kind === "fan_archive_replay") return 3;
  return 4;
}

function replayAnchorSourceLabel(kind: ReplayAnchorDTO["targetKind"]): string {
  if (kind === "official_replay") return "官方录播";
  if (kind === "fan_archive_replay") return "搬运录播";
  return "二创录播";
}

function replayAnchorTargetKey(anchor: ReplayAnchorDTO): string {
  const page = Number.isInteger(anchor.targetPage) && anchor.targetPage > 0 ? anchor.targetPage : 1;
  return `bilibili:anchor:${anchor.targetBvid}:${page}:${anchor.targetStartMs}`;
}

// Pick one playable page per source range, then concatenate consecutive ranges.
export function getPlayableReplayAnchorGroups(
  perf: Pick<PerformanceDTO, "replayAnchors" | "replayBvid">,
  excluded: ReadonlySet<string> = EMPTY_EXCLUDED_TARGETS,
): ReplayAnchorDTO[][] {
  const anchors = perf.replayAnchors;
  if (!anchors || anchors.length === 0) return [];

  const grouped = new Map<string, ReplayAnchorDTO[]>();
  for (const anchor of anchors) {
    if (!isValidPlayableReplayAnchor(anchor)) continue;
    const key = `${anchor.targetKind}:${anchor.targetBvid}`;
    const list = grouped.get(key);
    if (list) list.push(anchor);
    else grouped.set(key, [anchor]);
  }

  const groups: ReplayAnchorDTO[][] = [];
  for (const list of grouped.values()) {
    list.sort(
      (a, b) =>
        a.seq - b.seq ||
        a.sourceStartMs - b.sourceStartMs ||
        a.targetPage - b.targetPage ||
        a.targetStartMs - b.targetStartMs,
    );
    const versionsByRange = new Map<string, ReplayAnchorDTO[]>();
    let previous: ReplayAnchorDTO | undefined;
    for (const anchor of list) {
      const range = `${anchor.sourceStartMs}:${anchor.sourceEndMs}`;
      const versions = versionsByRange.get(range);
      if (versions) {
        versions.push(anchor);
      } else if (
        !previous ||
        (anchor.sourceStartMs >= previous.sourceStartMs && anchor.sourceEndMs > previous.sourceEndMs)
      ) {
        versionsByRange.set(range, [anchor]);
        previous = anchor;
      }
    }
    const sequence = [...versionsByRange.values()].map((versions) => {
      const available = versions.filter((anchor) => !excluded.has(replayAnchorTargetKey(anchor)));
      return available.find((anchor) => !anchor.alternateSourceRange) ?? available[0];
    });
    if (sequence.every((anchor) => anchor !== undefined)) groups.push(sequence);
  }

  groups.sort((a, b) => {
    const firstA = a[0]!;
    const firstB = b[0]!;
    const rankDiff = replayAnchorKindRank(firstA.targetKind) - replayAnchorKindRank(firstB.targetKind);
    if (rankDiff !== 0) return rankDiff;
    const seqDiff = firstA.seq - firstB.seq;
    if (seqDiff !== 0) return seqDiff;
    const matchA = firstA.targetBvid === perf.replayBvid ? 0 : 1;
    const matchB = firstB.targetBvid === perf.replayBvid ? 0 : 1;
    if (matchA !== matchB) return matchA - matchB;
    return firstB.confidence - firstA.confidence;
  });

  return groups;
}

export function selectPrimaryReplayAnchor(
  perf: Pick<PerformanceDTO, "replayAnchors" | "replayBvid">,
): ReplayAnchorDTO | null {
  const anchors = perf.replayAnchors;
  if (!anchors || anchors.length === 0) return null;
  let best: ReplayAnchorDTO | null = null;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const anchor of anchors) {
    if (!anchor.targetBvid) continue;
    const rank = replayAnchorKindRank(anchor.targetKind);
    if (rank > 3) continue;
    if (
      !best ||
      rank < bestRank ||
      (rank === bestRank &&
        (anchor.seq < best.seq ||
          (anchor.seq === best.seq &&
            anchor.targetBvid === perf.replayBvid &&
            best.targetBvid !== perf.replayBvid)))
    ) {
      best = anchor;
      bestRank = rank;
    }
  }
  return best;
}

export function estimateTrackDurationSec(perf?: PerformanceDTO): number {
  if (!perf) return 0;
  if (Number.isFinite(perf.durationMs) && perf.durationMs > 0) {
    return perf.durationMs / 1000;
  }
  const start = Number.isFinite(perf.biliStartSec) && perf.biliStartSec > 0 ? perf.biliStartSec : 0;
  if (perf.biliEndSec !== null && Number.isFinite(perf.biliEndSec) && perf.biliEndSec > start) {
    return perf.biliEndSec - start;
  }
  const primaryGroup = getPlayableReplayAnchorGroups(perf)[0];
  if (primaryGroup && primaryGroup.length > 0) {
    return primaryGroup.reduce(
      (sum, anchor) => sum + Math.max(0, anchor.targetEndMs / 1000 - anchor.targetStartMs / 1000),
      0,
    );
  }
  return 0;
}

function durationForTarget(perf: PerformanceDTO | undefined, target: AudioPlaybackTarget | null): number {
  const segments = target?.kind === "bilibili" ? target.segments : target ? [target] : [];
  const duration = segments.reduce((total, segment) => total + (segment.endSec === null ? 0 : segment.endSec - segment.startSec), 0);
  return duration || estimateTrackDurationSec(perf);
}

function isValidTrack(item: unknown): item is PerformanceDTO {
  if (!item || typeof item !== "object") return false;
  const candidate = item as Partial<PerformanceDTO>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    typeof candidate.title === "string" &&
    Array.isArray(candidate.members)
  );
}

function sanitizeQueue(items: readonly unknown[]): PerformanceDTO[] {
  const seen = new Set<string>();
  const result: PerformanceDTO[] = [];
  for (const item of items) {
    if (!isValidTrack(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
    if (result.length >= MAX_PERSISTED_QUEUE_LENGTH) break;
  }
  return result;
}

function buildBilibiliTargets(
  perf: PerformanceDTO,
  excluded: ReadonlySet<string>,
): AudioPlaybackTarget[] {
  if (excluded.has("bilibili")) return [];
  const targets: AudioPlaybackTarget[] = [];

  if (perf.biliBvid && hasAudioHealthBit(perf, AUDIO_HEALTH_BILI_CLIP)) {
    const page = Number.isInteger(perf.biliPage) && perf.biliPage > 0 ? perf.biliPage : 1;
    const targetKey = `bilibili:clip:${perf.biliBvid}:${page}`;
    if (!excluded.has(targetKey)) {
      const startSec = Number.isFinite(perf.biliStartSec) && perf.biliStartSec > 0 ? perf.biliStartSec : 0;
      const endSec =
        perf.biliEndSec !== null && Number.isFinite(perf.biliEndSec) && perf.biliEndSec > startSec
          ? perf.biliEndSec
          : null;
      const segment: BilibiliPlaybackSegment = {
        bvid: perf.biliBvid,
        page,
        startSec,
        endSec,
        targetKey,
      };
      targets.push({
        kind: "bilibili",
        targetKey,
        bvid: perf.biliBvid,
        page,
        startSec,
        endSec,
        segments: [segment],
      });
    }
  }

  targets.push(...buildReplayTargets(perf, excluded));
  return targets;
}

function buildReplayTargets(perf: PerformanceDTO, excluded: ReadonlySet<string>): AudioPlaybackTarget[] {
  if (excluded.has("bilibili")) return [];
  const targets: AudioPlaybackTarget[] = [];
  if (hasAudioHealthBit(perf, AUDIO_HEALTH_REPLAY_ANCHOR)) {
    for (const group of getPlayableReplayAnchorGroups(perf, excluded)) {
      const segments: BilibiliPlaybackSegment[] = group.map((anchor) => {
        const page = Number.isInteger(anchor.targetPage) && anchor.targetPage > 0 ? anchor.targetPage : 1;
        const startSec = anchor.targetStartMs / 1000;
        const endSec = anchor.targetEndMs / 1000;
        return {
          bvid: anchor.targetBvid,
          page,
          startSec,
          endSec,
          targetKey: replayAnchorTargetKey(anchor),
          anchor,
        };
      });
      if (segments.length === 0) continue;
      const first = segments[0]!;
      targets.push({
        kind: "bilibili",
        targetKey: first.targetKey,
        bvid: first.bvid,
        page: first.page,
        startSec: first.startSec,
        endSec: first.endSec,
        segments,
      });
    }
  }

  return targets;
}

function buildAudioTargetForKind(
  perf: PerformanceDTO,
  kind: AudioSourceKind,
  excluded: ReadonlySet<string> = EMPTY_EXCLUDED_TARGETS,
): AudioPlaybackTarget | null {
  if (kind === "cdn") return cdnTarget(perf, excluded);
  if (kind === "netease_studio") {
    if (excluded.has("netease_studio")) return null;
    return perf.studioNeteaseSongId && hasAudioHealthBit(perf, AUDIO_HEALTH_STUDIO)
      ? { kind: "netease_studio", targetKey: "netease_studio", songId: perf.studioNeteaseSongId, startSec: 0, endSec: null }
      : null;
  }
  if (kind === "netease") {
    if (excluded.has("netease")) return null;
    if (!perf.neteaseSongId || !hasAudioHealthBit(perf, AUDIO_HEALTH_NETEASE)) return null;
    const startSec = Number.isFinite(perf.neteaseStartSec) && (perf.neteaseStartSec ?? 0) > 0 ? perf.neteaseStartSec! : 0;
    const endSec = typeof perf.neteaseEndSec === "number" && perf.neteaseEndSec > startSec ? perf.neteaseEndSec : null;
    return { kind: "netease", targetKey: "netease", songId: perf.neteaseSongId, startSec, endSec };
  }
  return buildBilibiliTargets(perf, excluded)[0] ?? null;
}

/** 匹配原始版本和时间窗，避免同一场录播的其他歌曲命中。 */
export function audioCdnFor(perf: PerformanceDTO, target: AudioPlaybackTarget) {
  const cdn = perf.audioCdn;
  if (!cdn) return;
  if (target.kind === "bilibili") {
    if (target.segments.length !== 1 || target.bvid !== cdn.sourceId || target.page !== cdn.page) return;
  } else if (target.songId !== cdn.sourceId) return;
  if (Math.round(target.startSec * 1000) !== cdn.startMs ||
      (target.endSec === null ? null : Math.round(target.endSec * 1000)) !== cdn.endMs) return;
  return cdn;
}

/** 播放器的媒体时钟从切片开头起算，歌词和音源选择仍使用原目标。 */
export function cdnMediaTarget(target: AudioPlaybackTarget): AudioPlaybackTarget {
  if (target.kind !== "bilibili") return { ...target, startSec: 0, endSec: null };
  return {
    ...target, startSec: 0, endSec: null,
    segments: target.segments.map((segment) => ({ ...segment, startSec: 0, endSec: null })),
  };
}

// Keep the recording and its lyric anchors, but give the CDN its own selection and retry key. It outlives a failure of
// the recording it was cut from.
function cdnTarget(perf: PerformanceDTO, excluded: ReadonlySet<string>): AudioPlaybackTarget | null {
  const cdn = perf.audioCdn;
  if (!cdn || excluded.has("cdn")) return null;
  if (perf.id.startsWith("qq:") && cdn.sourceId === perf.id && perf.audioHealthMask !== 0) {
    return { kind: "cdn", targetKey: "cdn", songId: perf.id, file: cdn.file, startSec: 0, endSec: null };
  }
  const candidates = cdn.sourceId.startsWith("BV")
    ? buildBilibiliTargets(perf, EMPTY_EXCLUDED_TARGETS)
    : [buildAudioTargetForKind(perf, "netease"), buildAudioTargetForKind(perf, "netease_studio")];
  const origin = candidates.find((target) => target && audioCdnFor(perf, target));
  return origin ? { ...origin, targetKey: "cdn" } : null;
}

export type PlaybackSource = AudioSourceKind | "replay";

export function playbackSource(target: AudioPlaybackTarget): PlaybackSource {
  if (target.targetKey === "cdn") return "cdn";
  return target.kind === "bilibili" && target.segments[0]?.anchor ? "replay" : target.kind;
}

export function getPlaybackSourceTargets(perf: PerformanceDTO): AudioPlaybackTarget[] {
  const bili = buildBilibiliTargets(perf, EMPTY_EXCLUDED_TARGETS);
  return [
    buildAudioTargetForKind(perf, "netease_studio"),
    buildAudioTargetForKind(perf, "netease"),
    cdnTarget(perf, EMPTY_EXCLUDED_TARGETS),
    bili.find((target) => playbackSource(target) === "bilibili"),
    bili.find((target) => playbackSource(target) === "replay"),
  ].filter((target): target is AudioPlaybackTarget => target != null);
}

function findExactAudioTarget(
  perf: PerformanceDTO,
  key: string | null,
  excluded: ReadonlySet<string>,
): AudioPlaybackTarget | undefined {
  if (!key) return;
  if (key === "cdn" || key === "netease" || key === "netease_studio") return buildAudioTargetForKind(perf, key, excluded) ?? undefined;
  if (excluded.has(key) || excluded.has("bilibili")) return;
  const known = buildBilibiliTargets(perf, excluded).find((target) => target.targetKey === key);
  if (known) return known;

  const anchors = perf.replayAnchors ?? [];
  const saved = anchors.find((anchor) => replayAnchorTargetKey(anchor) === key);
  if (!saved) return;
  const alternatives = anchors.filter((anchor) =>
    anchor !== saved && anchor.targetBvid === saved.targetBvid && anchor.targetKind === saved.targetKind &&
    anchor.sourceStartMs === saved.sourceStartMs && anchor.sourceEndMs === saved.sourceEndMs,
  );
  const inOrder = new Set([...excluded, ...alternatives.map(replayAnchorTargetKey)]);
  return buildReplayTargets(perf, inOrder).find((target) => target.targetKey === key);
}

// A restored or manually selected target takes priority for this track only.
export function resolveCurrentAudioTarget(
  perf: PerformanceDTO,
  excludedTargets: ReadonlySet<string> | readonly string[] = playerState.failedAudioTargets,
): AudioPlaybackTarget | null {
  const excluded = excludedTargets instanceof Set ? excludedTargets : new Set(excludedTargets);
  return findExactAudioTarget(perf, playerState.preferredAudioTargetKey, excluded) ??
    resolveAudioTargetExcluding(perf, excluded, playerState.preferredAudioSource);
}

export function getAvailableAudioSources(perf: PerformanceDTO): AudioSourceKind[] {
  const sources: AudioSourceKind[] = [];
  if (buildAudioTargetForKind(perf, "netease_studio")) sources.push("netease_studio");
  if (buildAudioTargetForKind(perf, "netease")) sources.push("netease");
  if (cdnTarget(perf, EMPTY_EXCLUDED_TARGETS)) sources.push("cdn");
  if (buildAudioTargetForKind(perf, "bilibili")) sources.push("bilibili");
  return sources;
}

export function resolveAudioTargetExcluding(
  perf: PerformanceDTO,
  excludedTargets: ReadonlySet<string> | readonly string[],
  preferredSource: "auto" | AudioSourceKind = playerState.preferredAudioSource,
  playFrom: PlayFrom = playerState.playFrom,
): AudioPlaybackTarget | null {
  const excluded = excludedTargets instanceof Set ? excludedTargets : new Set(excludedTargets);

  if (preferredSource !== "auto") {
    const explicit = buildAudioTargetForKind(perf, preferredSource, excluded);
    if (explicit) return explicit;
  } else if (playFrom === "replay") {
    const replay = buildReplayTargets(perf, excluded)[0];
    if (replay) return replay;
  }

  // The AS CDN copy stands in for the recording it was cut from when that one fails.
  const copy = cdnTarget(perf, excluded);
  if (copy?.kind === preferredSource) return copy;
  for (const kind of preferredSourceOrder(perf.id)) {
    // NetEase streams come straight from its CDN; Bilibili ones pass through the main site, so the copy goes first.
    if (kind === "bilibili" && copy) return copy;
    const target = buildAudioTargetForKind(perf, kind, excluded);
    if (target) return target;
    if (copy?.kind === kind) return copy;
  }
  return null;
}

export function resolveAudioTarget(
  perf: PerformanceDTO,
  preferredSource: "auto" | AudioSourceKind = playerState.preferredAudioSource,
  playFrom: PlayFrom = playerState.playFrom,
): AudioPlaybackTarget | null {
  return resolveAudioTargetExcluding(perf, EMPTY_EXCLUDED_TARGETS, preferredSource, playFrom);
}

function loadPersistedState(): Pick<
  PlayerState & Pick<FmClock, "currentTimeSec">,
  | "queue"
  | "currentIndex"
  | "playedTrackIds"
  | "durationSec"
  | "currentTimeSec"
  | "preferredAudioTargetKey"
  | "volume"
  | "muted"
  | "playMode"
  | "playFrom"
  | "loudnessEnabled"
  | "activeAudioSource"
> {
  const defaults = {
    queue: [] as PerformanceDTO[],
    currentIndex: -1,
    playedTrackIds: [] as string[],
    durationSec: 0,
    currentTimeSec: 0,
    preferredAudioTargetKey: null as string | null,
    volume: 0.8,
    muted: false,
    playMode: "list" as PlayMode,
    playFrom: "auto" as PlayFrom,
    loudnessEnabled: true,
    activeAudioSource: null as AudioSourceKind | null,
  };
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as PersistedPlayerPayload | null;
    if (!parsed || typeof parsed !== "object") return defaults;

    const volume = typeof parsed.volume === "number" ? clampVolume(parsed.volume) : defaults.volume;
    const muted = typeof parsed.muted === "boolean" ? parsed.muted : defaults.muted;
    const playMode =
      typeof parsed.playMode === "string" && VALID_PLAY_MODES.has(parsed.playMode as PlayMode)
        ? (parsed.playMode as PlayMode)
        : defaults.playMode;
    const loudnessEnabled =
      typeof parsed.loudnessEnabled === "boolean" ? parsed.loudnessEnabled : defaults.loudnessEnabled;
    const playFrom: PlayFrom = parsed.playFrom === "replay" ? "replay" : "auto";
    const queue = Array.isArray(parsed.queue) ? sanitizeQueue(parsed.queue) : [];
    const rawIndex =
      typeof parsed.currentIndex === "number" && Number.isInteger(parsed.currentIndex)
        ? parsed.currentIndex
        : 0;
    const currentIndex = queue.length > 0 ? Math.max(0, Math.min(rawIndex, queue.length - 1)) : -1;
    const currentTrack = currentIndex >= 0 ? queue[currentIndex] : undefined;
    const queuedIds = new Set(queue.map(({ id }) => id));
    const playedTrackIds = Array.isArray(parsed.playedTrackIds)
      ? [...new Set(parsed.playedTrackIds.filter((id): id is string => typeof id === "string" && queuedIds.has(id)))]
      : [];
    const savedTarget = currentTrack && typeof parsed.audioTargetKey === "string"
      ? findExactAudioTarget(currentTrack, parsed.audioTargetKey, EMPTY_EXCLUDED_TARGETS)
      : undefined;
    const target = savedTarget ?? (currentTrack ? resolveAudioTarget(currentTrack, "auto", playFrom) : null);
    const durationSec = durationForTarget(currentTrack, target);
    const currentTimeSec = savedTarget && typeof parsed.currentTimeSec === "number" && Number.isFinite(parsed.currentTimeSec)
      ? Math.max(0, durationSec > 0 ? Math.min(parsed.currentTimeSec, durationSec) : parsed.currentTimeSec)
      : 0;

    return {
      queue,
      currentIndex,
      playedTrackIds,
      durationSec,
      volume,
      muted,
      playMode,
      playFrom,
      loudnessEnabled,
      activeAudioSource: target?.kind ?? null,
      currentTimeSec,
      preferredAudioTargetKey: savedTarget?.targetKey ?? null,
    };
  } catch {
    return defaults;
  }
}

const restored = loadPersistedState();

export interface FmClock {
  currentTimeSec: number;
  bufferedSec: number;
}

export const fmClock = reactive<FmClock>({ currentTimeSec: restored.currentTimeSec, bufferedSec: 0 });

// A seek is a command even when the requested time is unchanged.
export const seekRequest = shallowRef<{ seconds: number } | null>(null);

export const playerState = reactive<PlayerState>({
  queue: restored.queue,
  currentIndex: restored.currentIndex,
  playedTrackIds: restored.playedTrackIds,
  isPlaying: false,
  isLoading: false,
  preferredAudioTargetKey: restored.preferredAudioTargetKey,
  durationSec: restored.durationSec,
  volume: restored.volume,
  muted: restored.muted,
  playMode: restored.playMode,
  playFrom: restored.playFrom,
  activeAudioSource: restored.activeAudioSource,
  preferredAudioSource: "auto",
  failedAudioTargets: [],
  loudnessEnabled: restored.loudnessEnabled,
  liveLoudnessGainDb: 0,
  measuredLoudnessDb: null,
  gainDb: 0,
  bitrate: null,
  error: null,
  lyricsOpen: false,
  queueOpen: false,
  biliModal: null,
});

/** The own queue put aside while the radio plays a room's songs (radio/listen.ts), with the source picked for it. */
export interface QueueAside {
  queue: PerformanceDTO[];
  index: number;
  timeSec: number;
  durationSec: number;
  playFrom: PlayFrom;
  played: string[];
  preferredAudioSource: PlayerState["preferredAudioSource"];
  preferredAudioTargetKey: string | null;
  targetKey: string | null;
  /** What is left of the catalog selection it plays (takeCatalog). */
  catalog: CatalogRest | null;
}
/** Set while it is aside: that queue is what is saved, not the room's. */
export const queueAside: { saved: QueueAside | null } = { saved: null };

// Keep a window around the current track when saving long queues.
export function persistPlayerState(): void {
  if (typeof window === "undefined") return;
  try {
    const aside = queueAside.saved;
    const fullQueue = aside ? aside.queue : playerState.queue;
    let queue = fullQueue;
    let currentIndex =
      fullQueue.length === 0 ? -1 : Math.max(0, Math.min(aside ? aside.index : playerState.currentIndex, fullQueue.length - 1));
    if (fullQueue.length > MAX_PERSISTED_QUEUE_LENGTH) {
      const half = Math.floor(MAX_PERSISTED_QUEUE_LENGTH / 2);
      const start = Math.max(
        0,
        Math.min(currentIndex - half, fullQueue.length - MAX_PERSISTED_QUEUE_LENGTH),
      );
      queue = fullQueue.slice(start, start + MAX_PERSISTED_QUEUE_LENGTH);
      currentIndex = Math.max(0, Math.min(currentIndex - start, queue.length - 1));
    }
    const track = aside ? null : getCurrentTrack();
    const target = track && resolveCurrentAudioTarget(track);
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        volume: playerState.volume,
        muted: playerState.muted,
        playMode: playerState.playMode,
        playFrom: aside ? aside.playFrom : playerState.playFrom,
        loudnessEnabled: playerState.loudnessEnabled,
        queue,
        currentIndex,
        playedTrackIds: aside ? aside.played : playerState.playedTrackIds,
        currentTimeSec: aside ? aside.timeSec : fmClock.currentTimeSec,
        audioTargetKey: aside ? aside.targetKey : target?.targetKey ?? null,
      }),
    );
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}

export function setPlayerState(patch: Partial<PlayerState & FmClock>): void {
  const { currentTimeSec, bufferedSec, ...state } = patch;
  if (currentTimeSec !== undefined) fmClock.currentTimeSec = currentTimeSec;
  if (bufferedSec !== undefined) fmClock.bufferedSec = bufferedSec;
  Object.assign(playerState, state);
}

export function computeNormalizedVolume(volume: number, gainDb: number): number {
  const safeVolume = clampVolume(volume);
  if (!Number.isFinite(gainDb) || gainDb === 0) {
    return safeVolume;
  }
  const normalized = safeVolume * 10 ** (Math.max(-14, Math.min(10, gainDb)) / 20);
  if (!Number.isFinite(normalized)) return safeVolume;
  return Math.max(0, Math.min(1, normalized));
}

export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "00:00";
  const totalSec = Math.floor(seconds);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function getCurrentTrack(): PerformanceDTO | null {
  if (playerState.currentIndex < 0 || playerState.currentIndex >= playerState.queue.length) {
    return null;
  }
  return playerState.queue[playerState.currentIndex] ?? null;
}

// Resolve renamed tracks without replacing the media currently playing.
export function applyQueueSnapshots(fresh: Readonly<Record<string, PerformanceDTO>>): void {
  const previous = getCurrentTrack();
  const seen = new Map<string, number>();
  const queue: PerformanceDTO[] = [];
  let currentIndex = -1;
  let changed = false;
  playerState.queue.forEach((item, index) => {
    const isCurrent = index === playerState.currentIndex;
    const next = isCurrent && playerState.isPlaying ? item : fresh[item.id] ?? item;
    if (next !== item) changed = true;
    const existing = seen.get(next.id);
    if (existing !== undefined) {
      changed = true;
      if (isCurrent) currentIndex = existing;
      return;
    }
    seen.set(next.id, queue.length);
    if (isCurrent) currentIndex = queue.length;
    queue.push(next);
  });
  if (!changed) return;
  const current = queue[currentIndex];
  const currentChanged = current && current !== previous;
  const target = currentChanged ? resolveCurrentAudioTarget(current, EMPTY_EXCLUDED_TARGETS) : null;
  setPlayerState({
    queue,
    currentIndex,
    playedTrackIds: [...new Set(playerState.playedTrackIds.map((id) => fresh[id]?.id ?? id))],
    ...(currentChanged
      ? {
          durationSec: durationForTarget(current, target),
          activeAudioSource: target?.kind ?? null,
          failedAudioTargets: [],
        }
      : {}),
  });
  persistPlayerState();
}

export function isTrackActive(performanceId: string): boolean {
  return getCurrentTrack()?.id === performanceId;
}

export function isTrackPlaying(performanceId: string): boolean {
  return playerState.isPlaying && getCurrentTrack()?.id === performanceId;
}

export function markAudioTargetFailed(targetKey: string): void {
  if (!targetKey || playerState.failedAudioTargets.includes(targetKey)) return;
  setPlayerState({ failedAudioTargets: [...playerState.failedAudioTargets, targetKey] });
}

export function clearFailedAudioTargets(): void {
  if (playerState.failedAudioTargets.length === 0) return;
  setPlayerState({ failedAudioTargets: [] });
}

export function playPerformance(perf: PerformanceDTO, options: PlayOptions = {}): void {
  catalogRequest++;
  const playFrom = options.from ?? "auto";
  const existingIndex = playerState.queue.findIndex((item) => item.id === perf.id);
  if (existingIndex >= 0) {
    if (existingIndex === playerState.currentIndex) {
      if (options.from && playFrom !== playerState.playFrom) {
        const target = resolveAudioTarget(perf, "auto", playFrom);
        setPlayerState({
          isPlaying: true,
          currentTimeSec: 0,
          durationSec: durationForTarget(perf, target),
          playFrom,
          activeAudioSource: target?.kind ?? null,
          preferredAudioSource: "auto",
          preferredAudioTargetKey: null,
          failedAudioTargets: [],
          error: null,
        });
        seekTo(0);
        persistPlayerState();
        return;
      }
      const nextPlaying = !playerState.isPlaying;
      const exhausted =
        nextPlaying &&
        playerState.failedAudioTargets.length > 0 &&
        !resolveAudioTargetExcluding(
          perf,
          playerState.failedAudioTargets,
          playerState.preferredAudioSource,
        );
      setPlayerState({
        isPlaying: nextPlaying,
        ...(nextPlaying ? { error: null } : {}),
        ...(exhausted ? { failedAudioTargets: [] } : {}),
      });
      return;
    }
    setPlayerState({
      currentIndex: existingIndex,
      isPlaying: true,
      currentTimeSec: 0,
      durationSec: estimateTrackDurationSec(perf),
      playFrom,
      activeAudioSource: resolveAudioTarget(perf, "auto", playFrom)?.kind ?? null,
      preferredAudioSource: "auto",
      preferredAudioTargetKey: null,
      failedAudioTargets: [],
      liveLoudnessGainDb: 0,
      measuredLoudnessDb: null,
      error: null,
    });
    persistPlayerState();
    return;
  }
  const insertAt = playerState.currentIndex + 1;
  const nextQueue = [...playerState.queue.slice(0, insertAt), perf, ...playerState.queue.slice(insertAt)];
  setPlayerState({
    queue: nextQueue,
    currentIndex: insertAt,
    isPlaying: true,
    currentTimeSec: 0,
    durationSec: estimateTrackDurationSec(perf),
    playFrom,
    activeAudioSource: resolveAudioTarget(perf, "auto", playFrom)?.kind ?? null,
    preferredAudioSource: "auto",
    preferredAudioTargetKey: null,
    failedAudioTargets: [],
    liveLoudnessGainDb: 0,
    measuredLoudnessDb: null,
    error: null,
  });
  persistPlayerState();
}

export function playQueue(items: readonly PerformanceDTO[], startIndex = 0, options: PlayOptions = {}): void {
  catalogRequest++;
  catalog = undefined;
  const playFrom = options.from ?? "auto";
  const deduped: PerformanceDTO[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    deduped.push(item);
  }
  const requestedItem = items[startIndex];
  const playable = deduped.filter((item) => isPerformanceAudioPlayable(item));
  const list = playable.length > 0 ? playable : deduped;
  if (list.length === 0) return;

  let clamped = Math.max(0, Math.min(startIndex, list.length - 1));
  if (requestedItem) {
    const matched = list.findIndex((item) => item.id === requestedItem.id);
    if (matched >= 0) clamped = matched;
  }

  const active = list[clamped];
  // The song already loaded keeps its source loaded (fm/engine.ts), so starting it over takes a seek.
  const again = !!active && playerState.queue[playerState.currentIndex]?.id === active.id;
  shuffleBag = [];
  setPlayerState({
    queue: list,
    currentIndex: clamped,
    playedTrackIds: [],
    isPlaying: true,
    currentTimeSec: 0,
    durationSec: estimateTrackDurationSec(active),
    playFrom,
    activeAudioSource: active
      ? (resolveAudioTarget(active, "auto", playFrom)?.kind ?? null)
      : null,
    preferredAudioSource: "auto",
    preferredAudioTargetKey: null,
    failedAudioTargets: [],
    liveLoudnessGainDb: 0,
    measuredLoudnessDb: null,
    error: null,
  });
  if (again) seekRequest.value = { seconds: 0 };
  persistPlayerState();
}

export function playIndex(index: number): void {
  catalogRequest++;
  if (!Number.isInteger(index) || index < 0 || index >= playerState.queue.length) return;
  const target = playerState.queue[index];
  if (index === playerState.currentIndex) {
    const nextPlaying = !playerState.isPlaying;
    const exhausted =
      nextPlaying &&
      Boolean(target) &&
      playerState.failedAudioTargets.length > 0 &&
      !resolveAudioTargetExcluding(
        target!,
        playerState.failedAudioTargets,
        playerState.preferredAudioSource,
      );
    setPlayerState({
      isPlaying: nextPlaying,
      ...(nextPlaying ? { error: null } : {}),
      ...(exhausted ? { failedAudioTargets: [] } : {}),
    });
    return;
  }
  setPlayerState({
    currentIndex: index,
    isPlaying: true,
    currentTimeSec: 0,
    durationSec: estimateTrackDurationSec(target),
    activeAudioSource: target
      ? (resolveAudioTarget(target, "auto")?.kind ?? null)
      : null,
    preferredAudioSource: "auto",
    preferredAudioTargetKey: null,
    failedAudioTargets: [],
    liveLoudnessGainDb: 0,
    measuredLoudnessDb: null,
    error: null,
  });
  persistPlayerState();
  prefetchCatalog();
}

export function addToQueue(perf: PerformanceDTO): void {
  if (playerState.queue.some((item) => item.id === perf.id)) return;
  const nextQueue = [...playerState.queue, perf];
  const wasEmpty = playerState.currentIndex < 0;
  const nextIndex = wasEmpty ? 0 : playerState.currentIndex;

  const nextDuration = wasEmpty ? estimateTrackDurationSec(perf) : playerState.durationSec;

  setPlayerState({
    queue: nextQueue,
    currentIndex: nextIndex,
    durationSec: nextDuration,
    ...(wasEmpty
      ? {
          activeAudioSource: resolveAudioTarget(perf, "auto")?.kind ?? null,
          preferredAudioSource: "auto",
          preferredAudioTargetKey: null,
          failedAudioTargets: [],
        }
      : {}),
  });
  persistPlayerState();
}

export function playNext(perf: PerformanceDTO): void {
  if (playerState.currentIndex < 0 || playerState.queue.length === 0) {
    addToQueue(perf);
    return;
  }
  const current = playerState.queue[playerState.currentIndex];
  if (!current || current.id === perf.id) return;
  const rest = playerState.queue.filter((item) => item.id !== perf.id);
  const currentIndex = rest.findIndex((item) => item.id === current.id);
  const nextQueue = [...rest.slice(0, currentIndex + 1), perf, ...rest.slice(currentIndex + 1)];
  // Shuffled, it is still the one that comes next.
  if (playerState.playMode === "shuffle") shuffleBag = [perf.id, ...shuffleBag.filter((id) => id !== perf.id)];
  setPlayerState({ queue: nextQueue, currentIndex });
  persistPlayerState();
}

export function removeFromQueue(performanceId: string): void {
  const idx = playerState.queue.findIndex((item) => item.id === performanceId);
  if (idx < 0) return;
  const nextQueue = playerState.queue.filter((item) => item.id !== performanceId);
  if (catalog) catalog.ids = catalog.ids.filter((id) => id !== performanceId);
  if (nextQueue.length === 0) {
    catalog = undefined;
    setPlayerState({
      queue: [],
      currentIndex: -1,
      playedTrackIds: [],
      isPlaying: false,
      isLoading: false,
      currentTimeSec: 0,
      bufferedSec: 0,
      durationSec: 0,
      activeAudioSource: null,
      preferredAudioSource: "auto",
      preferredAudioTargetKey: null,
      failedAudioTargets: [],
      liveLoudnessGainDb: 0,
      measuredLoudnessDb: null,
      gainDb: 0,
      bitrate: null,
      error: null,
      lyricsOpen: false,
      queueOpen: false,
    });
    persistPlayerState();
    return;
  }

  const removedCurrent = idx === playerState.currentIndex;
  let nextIndex = playerState.currentIndex;
  if (idx < nextIndex) nextIndex -= 1;
  else if (removedCurrent) nextIndex = Math.min(nextIndex, nextQueue.length - 1);

  const playedTrackIds = playerState.playedTrackIds.filter((id) => id !== performanceId);
  if (removedCurrent) {
    const nextTrackItem = nextQueue[nextIndex];
    setPlayerState({
      queue: nextQueue,
      currentIndex: nextIndex,
      playedTrackIds,
      currentTimeSec: 0,
      durationSec: estimateTrackDurationSec(nextTrackItem),
      activeAudioSource: nextTrackItem
        ? (resolveAudioTarget(nextTrackItem, "auto")?.kind ?? null)
        : null,
      preferredAudioSource: "auto",
      preferredAudioTargetKey: null,
      failedAudioTargets: [],
      liveLoudnessGainDb: 0,
      measuredLoudnessDb: null,
      error: null,
    });
  } else {
    setPlayerState({ queue: nextQueue, currentIndex: nextIndex, playedTrackIds });
  }
  persistPlayerState();
}

export function clearQueue(): void {
  catalogRequest++;
  catalog = undefined;
  setPlayerState({
    queue: [],
    currentIndex: -1,
    playedTrackIds: [],
    isPlaying: false,
    isLoading: false,
    currentTimeSec: 0,
    bufferedSec: 0,
    durationSec: 0,
    activeAudioSource: null,
    preferredAudioSource: "auto",
    preferredAudioTargetKey: null,
    failedAudioTargets: [],
    liveLoudnessGainDb: 0,
    measuredLoudnessDb: null,
    gainDb: 0,
    bitrate: null,
    error: null,
    lyricsOpen: false,
    queueOpen: false,
  });
  persistPlayerState();
}

export function togglePlay(): void {
  const track = getCurrentTrack();
  if (!track) return;
  const nextPlaying = !playerState.isPlaying;
  const exhausted =
    nextPlaying &&
    playerState.failedAudioTargets.length > 0 &&
    !resolveAudioTargetExcluding(
      track,
      playerState.failedAudioTargets,
      playerState.preferredAudioSource,
    );
  setPlayerState({
    isPlaying: nextPlaying,
    ...(nextPlaying ? { error: null } : {}),
    ...(exhausted ? { failedAudioTargets: [] } : {}),
  });
}

export function pause(): void {
  setPlayerState({ isPlaying: false });
}

// Consume a shuffled round before drawing again.
let shuffleBag: string[] = [];

function shuffledIds(ids: string[]): string[] {
  const result = [...ids];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}

function nextShuffleIndex(): number {
  const queue = playerState.queue;
  const currentId = queue[playerState.currentIndex]?.id;
  const inQueue = new Set(queue.map((item) => item.id));
  shuffleBag = shuffleBag.filter((id) => inQueue.has(id) && id !== currentId);
  if (shuffleBag.length === 0) {
    shuffleBag = shuffledIds(queue.map((item) => item.id).filter((id) => id !== currentId));
  }
  const id = shuffleBag.shift();
  const index = queue.findIndex((item) => item.id === id);
  return index >= 0 ? index : (playerState.currentIndex + 1) % queue.length;
}

// Keep the full order as IDs. Only the current window crosses the player/UI boundary.
const CATALOG_BATCH = 50;
interface CatalogRest {
  ids: string[];
  pending: string[];
  /** `pending` is a new round: the songs of the one before leave the queue once its first ones are in. */
  wrapped?: boolean;
}
interface CatalogQueue extends CatalogRest {
  /** The next batch on its way; settles to whether it came. */
  loading?: Promise<boolean>;
}
let catalog: CatalogQueue | undefined;
let catalogRequest = 0;

/** Takes the rest of the selection out of the player, to be put aside with its queue (QueueAside). */
export function takeCatalog(): CatalogRest | null {
  catalogRequest++;
  const rest = catalog ? { ids: catalog.ids, pending: [...catalog.pending], wrapped: catalog.wrapped } : null;
  catalog = undefined;
  return rest;
}
/** Goes on with a selection once its queue is back. */
export function putCatalogBack(rest: CatalogRest | null): void {
  if (rest && playerState.queue.length) catalog = { ...rest };
}

function catalogOrder(ids: string[], mode: PlayMode, start?: string): string[] {
  if (mode === "shuffle") {
    return start ? [start, ...shuffledIds(ids.filter((id) => id !== start))] : shuffledIds(ids);
  }
  return ids.slice(start ? Math.max(0, ids.indexOf(start)) : 0);
}

async function catalogBatch(order: string[]): Promise<PerformanceDTO[]> {
  const ids = order.slice(0, CATALOG_BATCH);
  const { performances } = await lookupSongs(ids);
  return ids.flatMap((id) => {
    const item = performances[id];
    return item && isPerformanceAudioPlayable(item) ? [item] : [];
  });
}

export async function playCatalog(params: SongsQueryParams, mode?: PlayMode, start?: string): Promise<void> {
  const request = ++catalogRequest;
  try {
    const { ids } = await fetchSongQueue(params);
    if (request !== catalogRequest) return;
    const chosen = mode ?? playerState.playMode;
    const order = catalogOrder(ids, chosen, start && ids.includes(start) ? start : undefined);
    const items = order.length ? await catalogBatch(order) : [];
    if (request !== catalogRequest) return;
    if (!items.length) return reportCatalogError("当前筛选下没有可播放的曲目");
    setPlayerState({ playMode: chosen });
    playQueue(items);
    catalog = { ids, pending: order.slice(CATALOG_BATCH) };
  } catch {
    if (request === catalogRequest) reportCatalogError("曲库播放列表加载失败，请重试");
  }
}

export function catalogHasMore(includeLoop = false): boolean {
  return !!catalog && (catalog.pending.length > 0 || (includeLoop && catalog.ids.length > 1));
}

/** Puts the first batch of `pending` into the queue. */
function appendCatalog(state: CatalogQueue, items: PerformanceDTO[]): void {
  state.pending.splice(0, CATALOG_BATCH);
  const offset = state.wrapped ? playerState.currentIndex : Math.max(0, playerState.currentIndex - CATALOG_BATCH);
  state.wrapped = false;
  const queue = playerState.queue.slice(offset);
  const present = new Set(queue.map((item) => item.id));
  setPlayerState({
    queue: [...queue, ...items.filter((item) => !present.has(item.id))],
    currentIndex: playerState.currentIndex - offset,
  });
  persistPlayerState();
}

function refillCatalog(state: CatalogQueue): Promise<boolean> {
  if (state.loading) return state.loading;
  state.loading = catalogBatch(state.pending).then((items) => {
    if (state === catalog) appendCatalog(state, items);
    return true;
  }).catch(() => {
    if (state === catalog) reportCatalogError("后续曲目加载失败，请重试");
    return false;
  }).finally(() => { state.loading = undefined; });
  return state.loading;
}

/** Starts the selection's next round. Songs still in the queue are used as they are, with nothing to look up. */
function wrapCatalog(state: CatalogQueue): void {
  state.pending = catalogOrder(state.ids, playerState.playMode);
  if (state.pending[0] === getCurrentTrack()?.id) state.pending.push(state.pending.shift()!);
  state.wrapped = true;
  const held = new Map(playerState.queue.map((item) => [item.id, item]));
  const batch = state.pending.slice(0, CATALOG_BATCH);
  if (batch.every((id) => held.has(id))) appendCatalog(state, batch.map((id) => held.get(id)!));
}

function prefetchCatalog(): void {
  if (catalog?.pending.length && playerState.queue.length - playerState.currentIndex <= 10) {
    void refillCatalog(catalog);
  }
}

// Changing modes keeps the current audio playing, then draws from the entire selection.
function reorderCatalog(mode: PlayMode): void {
  const current = getCurrentTrack();
  if (!current || !catalog) return;
  const { ids } = catalog;
  const pending = catalogOrder(ids, mode, current.id).filter((id) => id !== current.id);
  catalog = { ids, pending };
  setPlayerState({ queue: [current], currentIndex: 0 });
  prefetchCatalog();
}

const atQueueEnd = () => playerState.currentIndex >= playerState.queue.length - 1;

/** Waits for the selection's next songs, then moves on to them; whether it did. */
async function moveOnOnceLoaded(state: CatalogQueue): Promise<boolean> {
  const current = getCurrentTrack();
  const wasPlaying = playerState.isPlaying;
  let came: boolean;
  // A batch with nothing playable in it is passed over.
  do came = await refillCatalog(state);
  while (came && catalog === state && atQueueEnd() && state.pending.length);
  // Something else was picked meanwhile, or the selection put into another order.
  if (getCurrentTrack() !== current || !catalog) return true;
  if (catalog !== state) return (await moveOn()) ?? true;
  if (atQueueEnd()) return false;
  // Paused while waiting, the next song waits paused.
  stepForward(playerState.isPlaying || !wasPlaying);
  return true;
}

/** Moves on to the next song: at once, or, answering with a promise, when the catalog's next songs are looked up. */
export function moveOn(): Promise<boolean> | undefined {
  if (!playerState.queue.length) return undefined;
  if (catalog && atQueueEnd() && catalog.ids.length > 1) {
    if (!catalog.pending.length) wrapCatalog(catalog);
    if (atQueueEnd()) return moveOnOnceLoaded(catalog);
  }
  stepForward(true);
  return undefined;
}

export function nextTrack(): void {
  void moveOn();
}

function stepForward(play: boolean): void {
  const len = playerState.queue.length;
  let nextIndex = (playerState.currentIndex + 1) % len;
  if (!catalog && playerState.playMode === "shuffle" && len > 1) {
    nextIndex = nextShuffleIndex();
  }
  const was = playerState.currentIndex;
  const target = playerState.queue[nextIndex];
  setPlayerState({
    currentIndex: nextIndex,
    isPlaying: play,
    currentTimeSec: 0,
    durationSec: estimateTrackDurationSec(target),
    activeAudioSource: target
      ? (resolveAudioTarget(target, "auto")?.kind ?? null)
      : null,
    preferredAudioSource: "auto",
    preferredAudioTargetKey: null,
    failedAudioTargets: [],
    liveLoudnessGainDb: 0,
    measuredLoudnessDb: null,
    error: null,
  });
  // The only song: the same source plays on where it was unless it is sent back too.
  if (nextIndex === was) seekTo(0);
  persistPlayerState();
  prefetchCatalog();
}

export function prevTrack(): void {
  const len = playerState.queue.length;
  if (len === 0) return;
  const prevIndex = (playerState.currentIndex - 1 + len) % len;
  const was = playerState.currentIndex;
  const target = playerState.queue[prevIndex];
  setPlayerState({
    currentIndex: prevIndex,
    isPlaying: true,
    currentTimeSec: 0,
    durationSec: estimateTrackDurationSec(target),
    activeAudioSource: target
      ? (resolveAudioTarget(target, "auto")?.kind ?? null)
      : null,
    preferredAudioSource: "auto",
    preferredAudioTargetKey: null,
    failedAudioTargets: [],
    liveLoudnessGainDb: 0,
    measuredLoudnessDb: null,
    error: null,
  });
  if (prevIndex === was) seekTo(0);
  persistPlayerState();
}

export function seekTo(seconds: number): void {
  const safe = Number.isFinite(seconds) ? seconds : 0;
  const clamped = Math.max(
    0,
    playerState.durationSec > 0 ? Math.min(safe, playerState.durationSec) : safe,
  );
  setPlayerState({ currentTimeSec: clamped });
  seekRequest.value = { seconds: clamped };
  if (!playerState.isPlaying) persistPlayerState();
}

export function setVolume(volume: number): void {
  const clamped = clampVolume(volume);
  setPlayerState({ volume: clamped, muted: clamped === 0 });
  persistPlayerState();
}

export function toggleMute(): void {
  if (playerState.muted && playerState.volume === 0) {
    setPlayerState({ muted: false, volume: 0.8 });
  } else {
    setPlayerState({ muted: !playerState.muted });
  }
  persistPlayerState();
}

export function cyclePlayMode(): void {
  const order: PlayMode[] = ["list", "repeat-one", "shuffle"];
  const idx = order.indexOf(playerState.playMode);
  setPlayMode(order[(idx + 1) % order.length] ?? "list");
}

export function setPlayMode(mode: PlayMode): void {
  if (!VALID_PLAY_MODES.has(mode) || playerState.playMode === mode) return;
  if ((mode === "shuffle") !== (playerState.playMode === "shuffle")) reorderCatalog(mode);
  setPlayerState({ playMode: mode });
  persistPlayerState();
}

export function toggleLoudnessEnabled(): void {
  setPlayerState({ loudnessEnabled: !playerState.loudnessEnabled });
  persistPlayerState();
}

export function setPreferredAudioSource(source: "auto" | AudioSourceKind): void {
  setPlayerState({
    preferredAudioSource: source,
    preferredAudioTargetKey: null,
    failedAudioTargets: [],
    error: null,
  });
}

export function choosePlaybackSource(target: AudioPlaybackTarget): void {
  const track = getCurrentTrack();
  if (!track) return;
  const durationSec = durationForTarget(track, target);
  setPlayerState({
    durationSec,
    currentTimeSec: durationSec > 0 ? Math.min(fmClock.currentTimeSec, durationSec) : fmClock.currentTimeSec,
    preferredAudioSource: "auto",
    preferredAudioTargetKey: target.targetKey,
    failedAudioTargets: [],
    error: null,
  });
  persistPlayerState();
}

export function playVersionAt(perf: PerformanceDTO, target: AudioPlaybackTarget, timeSec: number): void {
  playPerformance(perf, { from: playerState.playFrom });
  setPlayerState({
    preferredAudioTargetKey: target.targetKey,
    activeAudioSource: target.kind,
    durationSec: durationForTarget(perf, target),
    isPlaying: true,
    currentTimeSec: timeSec,
  });
  persistPlayerState();
}

export function rememberPlayedTrack(id: string): void {
  const ids = playerState.playedTrackIds;
  if (ids[0] === id) return;
  setPlayerState({ playedTrackIds: [id, ...ids.filter((item) => item !== id)].slice(0, MAX_PERSISTED_QUEUE_LENGTH) });
}

export function moveUpcomingTrack(from: number, to: number): void {
  if (from === to || Math.min(from, to) <= playerState.currentIndex || Math.max(from, to) >= playerState.queue.length) return;
  const queue = [...playerState.queue];
  const [track] = queue.splice(from, 1);
  queue.splice(to, 0, track!);
  setPlayerState({ queue: queue });
  persistPlayerState();
}

export function openNowPlaying(): void {
  setPlayerState({ lyricsOpen: true, queueOpen: false });
}

export function closeNowPlaying(): void {
  setPlayerState({ lyricsOpen: false });
}

export function toggleNowPlaying(): void {
  setPlayerState({ lyricsOpen: !playerState.lyricsOpen, queueOpen: false });
}

export function openQueuePanel(): void {
  setPlayerState({ queueOpen: true });
}

export function closeQueuePanel(): void {
  setPlayerState({ queueOpen: false });
}

export function toggleQueuePanel(): void {
  setPlayerState({ queueOpen: !playerState.queueOpen });
}

export function openBiliModal(target: BiliModalTarget): void {
  setPlayerState({ biliModal: target, isPlaying: false });
}

export function performanceVideoBvid(perf: Pick<PerformanceDTO, "biliBvid" | "videoBvid">): string | null {
  return perf.videoBvid === undefined ? perf.biliBvid : perf.videoBvid;
}

export function openPerformanceVideo(perf: PerformanceDTO, preferReplay = false): void {
  const replayAnchor = selectPrimaryReplayAnchor(perf);
  const hasReplay = Boolean(replayAnchor || perf.replayBvid);
  const videoBvid = performanceVideoBvid(perf);
  const openReplay = preferReplay ? hasReplay : !videoBvid && hasReplay;

  if (openReplay) {
    if (replayAnchor) {
      const page =
        Number.isInteger(replayAnchor.targetPage) && replayAnchor.targetPage > 0
          ? replayAnchor.targetPage
          : 1;
      const startSec =
        Number.isFinite(replayAnchor.targetStartMs) && replayAnchor.targetStartMs >= 0
          ? Math.floor(replayAnchor.targetStartMs / 1000)
          : 0;
      const endSec =
        Number.isFinite(replayAnchor.targetEndMs) && replayAnchor.targetEndMs > replayAnchor.targetStartMs
          ? Math.ceil(replayAnchor.targetEndMs / 1000)
          : null;
      const sourceLabel = replayAnchorSourceLabel(replayAnchor.targetKind);
      openBiliModal({
        bvid: replayAnchor.targetBvid,
        page,
        startSec,
        endSec,
        title: perf.title,
        subtitle: perf.replayTitle || `${perf.date} ${sourceLabel}`,
        sourceLabel,
      });
      return;
    }
    if (!perf.replayBvid) return;
    openBiliModal({
      bvid: perf.replayBvid,
      page: null,
      startSec: null,
      endSec: null,
      title: perf.title,
      subtitle: perf.replayTitle || `${perf.date} 官方录播`,
      sourceLabel: "官方录播",
    });
    return;
  }

  if (!videoBvid) return;
  // Preview videos can have different page numbers and offsets.
  const sameAsPlayed = videoBvid === perf.biliBvid;
  openBiliModal({
    bvid: videoBvid,
    page: sameAsPlayed && Number.isInteger(perf.biliPage) && perf.biliPage > 0 ? perf.biliPage : 1,
    startSec: sameAsPlayed && Number.isFinite(perf.biliStartSec) && perf.biliStartSec >= 0 ? perf.biliStartSec : 0,
    endSec: sameAsPlayed ? perf.biliEndSec : null,
    title: perf.title,
    subtitle: (sameAsPlayed && perf.biliTitle) || [formatPerformanceMembers(perf, " / "), perf.date].filter(Boolean).join(" · "),
    sourceLabel: "B 站歌切",
  });
}

export function closeBiliModal(): void {
  setPlayerState({ biliModal: null });
}
