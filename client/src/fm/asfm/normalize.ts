// Vendored from the Asasfans radio (fm/packages/shared), same author.
import type { AnchorTargetKind, AudioSourceKind, PerformanceDTO, ReplayAnchorDTO } from "./types";

export const AUDIO_HEALTH_NETEASE = 1 << 0;
export const AUDIO_HEALTH_STUDIO = 1 << 1;
export const AUDIO_HEALTH_BILI_CLIP = 1 << 2;
export const AUDIO_HEALTH_REPLAY_ANCHOR = 1 << 3;
export const AUDIO_HEALTH_ALL =
  AUDIO_HEALTH_NETEASE | AUDIO_HEALTH_STUDIO | AUDIO_HEALTH_BILI_CLIP | AUDIO_HEALTH_REPLAY_ANCHOR;

export type AudioPlayabilityInput = Pick<
  PerformanceDTO,
  "neteaseSongId" | "studioNeteaseSongId" | "biliBvid"
> &
  Partial<Pick<PerformanceDTO, "audioHealthMask" | "replayAnchors" | "id" | "audioCdn">>;

const PLAYABLE_REPLAY_TARGET_KINDS: ReadonlySet<AnchorTargetKind> = new Set([
  "official_replay",
  "erchuang_replay",
  "erchuang_legacy_replay",
  "fan_archive_replay",
]);

/** Whether a replay anchor represents a valid playable replay segment (any replay uploader tier). */
export function isValidPlayableReplayAnchor(anchor: ReplayAnchorDTO): boolean {
  if (!anchor.targetBvid) return false;
  if (!PLAYABLE_REPLAY_TARGET_KINDS.has(anchor.targetKind)) return false;
  if (!Number.isFinite(anchor.targetStartMs) || !Number.isFinite(anchor.targetEndMs)) return false;
  if (anchor.targetStartMs < 0 || anchor.targetEndMs <= anchor.targetStartMs) return false;
  return Math.ceil(anchor.targetEndMs / 1000) > Math.floor(anchor.targetStartMs / 1000);
}

/** Determine the preferred direct audio streaming backend for a performance, respecting audioHealthMask and replayAnchors. */
export function getPerformanceAudioSource(
  perf: AudioPlayabilityInput,
  preferStudio = true,
): AudioSourceKind | null {
  const mask =
    typeof perf.audioHealthMask === "number" && Number.isFinite(perf.audioHealthMask)
      ? perf.audioHealthMask
      : AUDIO_HEALTH_ALL;
  if (mask === 0) return null;
  if (perf.id?.startsWith("qq:") && perf.audioCdn?.sourceId === perf.id) return "cdn";

  const hasStudio = Boolean(perf.studioNeteaseSongId && (mask & AUDIO_HEALTH_STUDIO) !== 0);
  const hasNetease = Boolean(perf.neteaseSongId && (mask & AUDIO_HEALTH_NETEASE) !== 0);
  const hasBili =
    Boolean(perf.biliBvid && (mask & AUDIO_HEALTH_BILI_CLIP) !== 0) ||
    ((mask & AUDIO_HEALTH_REPLAY_ANCHOR) !== 0 &&
      Array.isArray(perf.replayAnchors) &&
      perf.replayAnchors.some(isValidPlayableReplayAnchor));

  if (preferStudio && hasStudio) return "netease_studio";
  if (hasNetease) return "netease";
  if (hasStudio) return "netease_studio";
  if (hasBili) return "bilibili";
  return null;
}

/** Whether a performance has any directly playable audio source (NetEase, Bilibili clip, or replay anchor), respecting audioHealthMask. */
export function isPerformanceAudioPlayable(perf: AudioPlayabilityInput): boolean {
  return getPerformanceAudioSource(perf) !== null;
}

export function formatDurationMs(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return "--:--";
  const totalSec = Math.round(durationMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}
