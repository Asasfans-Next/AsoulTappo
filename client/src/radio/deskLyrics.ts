import type { LyricLine } from "../fm/lyrics";

/** A line of lyrics: when it starts, in seconds into the track, and its text. */
export interface DeskLyricLine { t: number; text: string; words?: LyricLine["words"] }

/** The track and its lines, sent when either changes (`fm:lyrics`). */
export interface DeskLyrics {
  /** A track is in the player. */
  has: boolean;
  title: string;
  /** Who sings it, shown with the title when there are no timed lines. */
  artist: string;
  /** Timed lines, in order; empty when the track has none (or only untimed text). */
  lines: DeskLyricLine[];
}

/** Where the track is, sent on every change of state and once a second while it plays (`fm:lyrics-clock`). */
export interface DeskLyricsClock {
  /** Seconds into the track at `at`. */
  time: number;
  /** `Date.now()` on the desk when `time` was read. */
  at: number;
  playing: boolean;
  /** Playback is requested, but the playhead waits for audio. */
  buffering?: boolean;
}

/** What the lyrics window's keys ask of the desk (`fmLyrics` requests). */
export type DeskLyricsOp = "toggle" | "next" | "prev" | "lock" | "close" | "bigger" | "smaller";

export const EMPTY_DESK_LYRICS: DeskLyrics = { has: false, title: "", artist: "", lines: [] };

/** The time now on the window's own clock, `now` being its `Date.now()`. */
export function clockTime(clock: DeskLyricsClock, now: number): number {
  return clock.playing && !clock.buffering ? clock.time + Math.max(0, now - clock.at) / 1000 : clock.time;
}

/** A line starting this many seconds ahead counts already. */
const LINE_LEAD = 0.12;

/** The index of the line being sung at `time`, -1 before the first. A line starting slightly ahead counts already. */
export function lineAt(lines: readonly DeskLyricLine[], time: number, lead = LINE_LEAD): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.t <= time + lead) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** Seconds from `time` until the next line counts (`lineAt`), null after the last line has. */
export function untilNextLine(lines: readonly DeskLyricLine[], time: number, lead = LINE_LEAD): number | null {
  const next = lines[lineAt(lines, time, lead) + 1];
  return next ? Math.max(0, next.t - lead - time) : null;
}

/** What the window shows at `time`: the line being sung; before the first line, or without timed lines, the title. */
export function deskLine(lyrics: DeskLyrics, time: number): string {
  const i = lineAt(lyrics.lines, time);
  if (i >= 0) return lyrics.lines[i]!.text;
  return lyrics.artist ? `${lyrics.title} - ${lyrics.artist}` : lyrics.title;
}

export function deskFrame(lyrics: DeskLyrics, time: number, idle: string) {
  const early = lineAt(lyrics.lines, time);
  // Plain LRC may lead slightly. A word-timed line must keep its true onset and final syllable.
  const exact = lineAt(lyrics.lines, time, 0);
  const index = lyrics.lines[early]?.words?.length || lyrics.lines[exact]?.words?.length ? exact : early;
  const current = lyrics.lines[index];
  return {
    index, words: current?.words,
    text: current?.text ?? (lyrics.has ? [lyrics.title, lyrics.artist].filter(Boolean).join(" · ") : idle),
    next: lyrics.lines[index + 1]?.text,
    elapsed: current ? (time - current.t) * 1000 : 0,
  };
}

/** Whole words plus the fraction of the current word that has been sung. Hold in rests. */
export function wordCursor(words: NonNullable<DeskLyricLine["words"]>, elapsed: number): number {
  for (let i = 0; i < words.length; ++i) {
    const [, start, duration] = words[i]!;
    if (elapsed <= start) return i;
    if (elapsed < start + duration) return i + (elapsed - start) / duration;
  }
  return words.length;
}
