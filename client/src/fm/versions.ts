import { fetchWorkDetail } from "./api";
import type { PerformanceDTO } from "./asfm";
import { findMatchingLyricLine, loadLyrics, lyricPlaybackTimeSec, parseLrc, type LyricLine } from "./lyrics";
import {
  getPlaybackSourceTargets, playbackSource, playerState, resolveAudioTarget, resolveCurrentAudioTarget, type AudioPlaybackTarget,
} from "./player-store";

const works = new Map<string, Promise<PerformanceDTO[]>>();

export function workPerformances(workId: string): Promise<PerformanceDTO[]> {
  const cached = works.get(workId);
  if (cached) return cached;
  const request = fetchWorkDetail(workId).then((work) => work.performances).catch((error: unknown) => {
    works.delete(workId);
    throw error;
  });
  works.set(workId, request);
  return request;
}

export interface LyricVersion {
  track: PerformanceDTO;
  target: AudioPlaybackTarget;
  time: number;
}

export async function findLyricVersions(track: PerformanceDTO, lines: readonly LyricLine[], index: number): Promise<{
  matches: LyricVersion[];
  failed: boolean;
}> {
  const active = resolveCurrentAudioTarget(track);
  const preferred = active ? playbackSource(active) : null;
  const versions = (await workPerformances(track.workId)).filter((version) => version.id !== track.id && version.hasLyrics);
  const results = await Promise.allSettled(versions.map(async (version): Promise<LyricVersion | null> => {
    const available = getPlaybackSourceTargets(version);
    const primary = available.find((candidate) => playbackSource(candidate) === preferred)
      ?? resolveAudioTarget(version, "auto", playerState.playFrom);
    const targets = primary ? [primary, ...available.filter((candidate) => candidate.targetKey !== primary.targetKey)] : available;
    let error: unknown;
    let hadLyrics = false;
    for (const target of targets) {
      const sources = new Set(target.kind === "bilibili" && target.segments[0]?.anchor
        ? target.segments.map((segment) => segment.anchor!.sourceKind)
        : [target.kind]);
      for (const source of sources) {
        try {
          const lyrics = await loadLyrics(version.id, source);
          hadLyrics = true;
          const parsed = parseLrc(lyrics.lrcText ?? "");
          if (!parsed.synced) continue;
          const matching = findMatchingLyricLine(lines, index, parsed.lines);
          if (!matching) continue;
          const time = lyricPlaybackTimeSec(matching.timeSec, target, lyrics);
          if (time !== null) return { track: version, target, time };
        } catch (cause) {
          error = cause;
        }
      }
    }
    if (error && !hadLyrics) throw error;
    return null;
  }));
  return {
    matches: results.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []),
    failed: results.some((result) => result.status === "rejected"),
  };
}
