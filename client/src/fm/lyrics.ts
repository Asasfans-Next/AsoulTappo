import type { AudioSourceKind, LyricsResponseDTO, ReplayAnchorDTO } from "./asfm";
import { fetchLyrics } from "./api";
import type { AudioPlaybackTarget } from "./player-store";

export interface LyricLine {
  words?: NonNullable<LyricsResponseDTO["wordTimings"]>[number]["words"];
  timeSec: number;
  text: string;
}

export interface ParsedLyrics {
  synced: boolean;
  lines: LyricLine[];
}

export interface SyncSourceCandidate {
  source: AudioSourceKind;
  lyrics: LyricsResponseDTO;
}

const TIMESTAMP_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const OFFSET_RE = /\[offset:([+-]?\d+)\]/i;
const META_TAG_RE = /^\[(ti|ar|al|by|offset|re|ve):.*\]$/i;

export function parseLrc(lrcText: string, timings?: LyricsResponseDTO["wordTimings"]): ParsedLyrics {
  const normalized = lrcText.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return { synced: false, lines: [] };

  let offsetSec = 0;
  const offsetMatch = normalized.match(OFFSET_RE);
  if (offsetMatch?.[1]) {
    const parsedOffset = Number.parseInt(offsetMatch[1], 10);
    if (Number.isFinite(parsedOffset)) offsetSec = parsedOffset / 1000;
  }

  const timedEntries: Array<{ timeSec: number; text: string; order: number }> = [];
  const plainLines: string[] = [];
  let order = 0;

  for (const rawLine of normalized.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    TIMESTAMP_RE.lastIndex = 0;
    const matches = [...trimmed.matchAll(TIMESTAMP_RE)];
    if (matches.length > 0) {
      const text = trimmed.replace(TIMESTAMP_RE, "").trim();
      if (!text) continue;
      for (const match of matches) {
        const mins = Number.parseInt(match[1] ?? "0", 10);
        const secs = Number.parseInt(match[2] ?? "0", 10);
        const fracRaw = match[3] ?? "";
        let fracSec = 0;
        if (fracRaw.length === 1) fracSec = Number.parseInt(fracRaw, 10) / 10;
        else if (fracRaw.length === 2) fracSec = Number.parseInt(fracRaw, 10) / 100;
        else if (fracRaw.length === 3) fracSec = Number.parseInt(fracRaw, 10) / 1000;
        const timeSec = Math.max(0, mins * 60 + secs + fracSec + offsetSec);
        timedEntries.push({ timeSec, text, order: order++ });
      }
    } else if (!META_TAG_RE.test(trimmed)) {
      plainLines.push(trimmed);
    }
  }

  if (timedEntries.length > 0) {
    timedEntries.sort((a, b) => a.timeSec - b.timeSec || a.order - b.order);
    return {
      synced: true,
      lines: timedEntries.map(({ timeSec, text }, i) => {
        const words = timings?.[i]?.words;
        return words?.length && words.map(([part]) => part).join("") === text
          ? { timeSec, text, words } : { timeSec, text };
      }),
    };
  }

  return {
    synced: false,
    lines: plainLines.map((text) => ({ timeSec: -1, text })),
  };
}

export function sourceOffset(
  offsets: LyricsResponseDTO["sourceOffsets"],
  source: AudioSourceKind | null,
): number | undefined {
  const offset = source ? offsets?.[source] : undefined;
  return typeof offset === "number" && Number.isFinite(offset) ? offset : undefined;
}

export function canSyncLyricsSource(data: LyricsResponseDTO, source: AudioSourceKind | null): boolean {
  return data.hasLiveTimeline === true && (
    data.audioSourceKind === "any" ||
    (source !== null && (data.audioSourceKind === source || sourceOffset(data.sourceOffsets, source) !== undefined))
  );
}

export function selectSyncAudioSource(
  currentSource: AudioSourceKind | null,
  currentCanSync: boolean,
  candidates: readonly SyncSourceCandidate[],
): SyncSourceCandidate | null {
  if (currentCanSync) return null;

  let selected: SyncSourceCandidate | null = null;
  let bestPriority = Infinity;
  for (const candidate of candidates) {
    const { source, lyrics } = candidate;
    if (source === currentSource || lyrics.hasLiveTimeline !== true) continue;

    const offset = sourceOffset(lyrics.sourceOffsets, source);
    if (lyrics.audioSourceKind !== source && offset === undefined) continue;
    const priority = lyrics.audioSourceKind === source ? 0 : offset === 0 ? 1 : 2;
    if (priority >= bestPriority || !parseLrc(lyrics.lrcText ?? "").synced) continue;

    selected = candidate;
    bestPriority = priority;
  }
  return selected;
}

export function convertAudioSourceTime(
  timeSec: number,
  from: AudioSourceKind | null,
  to: AudioSourceKind,
  offsets: LyricsResponseDTO["sourceOffsets"],
): number {
  return timeSec - (sourceOffset(offsets, from) ?? 0) + (sourceOffset(offsets, to) ?? 0);
}

const SRT_MAX_CUE_SEC = 8;

function formatSrtTime(totalSec: number): string {
  const ms = Math.max(0, Math.round(totalSec * 1000));
  const pad = (value: number, width: number) => String(value).padStart(width, "0");
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)},${pad(ms % 1000, 3)}`;
}

export function lyricsToSrt(lines: readonly LyricLine[], offsetSec = 0): string {
  const timed = lines.filter((line) => line.timeSec >= 0 && line.text.trim());
  return timed
    .map((line, index) => {
      const start = Math.max(0, line.timeSec + offsetSec);
      const next = timed[index + 1];
      const nextStart = next ? Math.max(0, next.timeSec + offsetSec) : Number.POSITIVE_INFINITY;
      const end = Math.min(nextStart, start + SRT_MAX_CUE_SEC);
      return `${index + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${line.text.trim()}\n`;
    })
    .join("\n");
}

export function formatLyricSource(source: string | null | undefined): string | null {
  if (!source) return null;
  const key = source.trim().toLowerCase();
  if (!key) return null;
  if (key === "mms_fa") return "声学对齐";
  if (key === "dtw") return "音频对齐";
  if (key.includes("vtb")) return "VTB-STUDIO";
  if (key.includes("netease")) return "网易云";
  if (key === "qq_music") return "QQ 音乐";
  return source;
}

export function lyricsCacheKey(performanceId: string, source: AudioSourceKind | null): string {
  return `${performanceId}:${source ?? "auto"}`;
}

export function lyricsCanScroll(data: LyricsResponseDTO, source: AudioSourceKind | null): boolean {
  return canSyncLyricsSource(data, source) && parseLrc(data.lrcText ?? "").synced;
}

export function pickLyricsSyncSource(
  results: readonly { source: AudioSourceKind; lyrics: LyricsResponseDTO | null }[],
  preferredOrder: readonly AudioSourceKind[],
): AudioSourceKind | null {
  for (const source of preferredOrder) {
    const entry = results.find((item) => item.source === source);
    if (entry?.lyrics && lyricsCanScroll(entry.lyrics, source)) return source;
  }
  return null;
}

const lyricsCache = new Map<string, LyricsResponseDTO>();
const pendingLyrics = new Map<string, Promise<LyricsResponseDTO>>();
/** Lyrics kept for the songs looked at last; older ones are fetched again if their song comes back. */
const LYRICS_KEPT = 60;

function keepLyrics(key: string, data: LyricsResponseDTO): void {
  lyricsCache.delete(key);
  lyricsCache.set(key, data);
  if (lyricsCache.size > LYRICS_KEPT) lyricsCache.delete(lyricsCache.keys().next().value as string);
}

export function getCachedLyrics(performanceId: string, source: AudioSourceKind | null): LyricsResponseDTO | undefined {
  const key = lyricsCacheKey(performanceId, source);
  const cached = lyricsCache.get(key);
  if (cached) keepLyrics(key, cached);
  return cached;
}

// Share a pending request across the player and lyrics views.
export function loadLyrics(performanceId: string, source: AudioSourceKind | null, signal?: AbortSignal): Promise<LyricsResponseDTO> {
  const key = lyricsCacheKey(performanceId, source);
  const cached = lyricsCache.get(key);
  if (cached) {
    keepLyrics(key, cached);
    return Promise.resolve(cached);
  }
  const existing = pendingLyrics.get(key);
  if (existing) return existing;
  const release = () => {
    if (pendingLyrics.get(key) === request) pendingLyrics.delete(key);
  };
  const request = fetchLyricsForSource(performanceId, source, signal)
    .then((data) => {
      if (!signal?.aborted) keepLyrics(key, data);
      return data;
    })
    .finally(() => {
      signal?.removeEventListener("abort", release);
      release();
    });
  pendingLyrics.set(key, request);
  signal?.addEventListener("abort", release, { once: true });
  return request;
}

export function forgetLyrics(performanceId: string, source: AudioSourceKind | null): void {
  const key = lyricsCacheKey(performanceId, source);
  lyricsCache.delete(key);
  pendingLyrics.delete(key);
}

export function fetchLyricsForSource(
  performanceId: string,
  source: AudioSourceKind | null,
  signal?: AbortSignal,
): Promise<LyricsResponseDTO> {
  return fetchLyrics(performanceId, source, { signal });
}

// Anchor times are milliseconds. Lyric offsets are seconds.
export function replayLyricTimeSec(
  lyricTimeSec: number,
  anchor: Pick<ReplayAnchorDTO, "sourceKind" | "sourceStartMs" | "targetStartMs">,
  lyrics: LyricsResponseDTO,
): number | null {
  if (!canSyncLyricsSource(lyrics, anchor.sourceKind)) return null;
  return lyricTimeSec + (sourceOffset(lyrics.sourceOffsets, anchor.sourceKind) ?? 0)
    + (anchor.targetStartMs - anchor.sourceStartMs) / 1000;
}

export function lyricPlaybackTimeSec(
  lyricTimeSec: number,
  target: AudioPlaybackTarget,
  lyrics: LyricsResponseDTO,
): number | null {
  if (lyricTimeSec < 0) return null;
  const segments = target.kind === "bilibili" ? target.segments : [target];
  let elapsed = 0;
  for (const segment of segments) {
    const anchor = "anchor" in segment ? segment.anchor : undefined;
    const absolute = anchor
      ? replayLyricTimeSec(lyricTimeSec, anchor, lyrics)
      : canSyncLyricsSource(lyrics, target.kind) ? lyricTimeSec + (sourceOffset(lyrics.sourceOffsets, target.kind) ?? 0) : null;
    if (absolute !== null && absolute >= segment.startSec - 0.001 &&
      (segment.endSec === null || absolute < segment.endSec)) {
      return elapsed + Math.max(0, absolute - segment.startSec);
    }
    if (segment.endSec !== null) elapsed += segment.endSec - segment.startSec;
  }
  return null;
}

function normalizeLyricLine(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{White_Space}]/gu, "");
}

export function findMatchingLyricLine(
  lines: readonly LyricLine[],
  index: number,
  candidate: readonly LyricLine[],
): LyricLine | null {
  const line = lines[index];
  if (!line) return null;
  const text = normalizeLyricLine(line.text);
  if (!text) return null;
  let occurrence = lines.slice(0, index + 1).filter((entry) => normalizeLyricLine(entry.text) === text).length;
  for (const entry of candidate) {
    if (normalizeLyricLine(entry.text) === text && --occurrence === 0) return entry;
  }
  return null;
}
