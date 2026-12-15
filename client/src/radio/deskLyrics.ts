// What the desk sends the radio's lyrics window (LyricsApp.vue), and how that window lays the lines out: two rows,
// the line being sung fills from left to right as it goes, and the rows take turns, the upper one left aligned and
// the lower one right aligned, like the desktop lyrics of the common music players.

/** A line of lyrics: when it starts, in seconds into the track, and its text. */
export interface DeskLyricLine { t: number; text: string }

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
}

/** What the lyrics window's keys ask of the desk (`fmLyrics` requests). */
export type DeskLyricsOp = "toggle" | "next" | "prev" | "lock" | "close" | "bigger" | "smaller";

export const EMPTY_DESK_LYRICS: DeskLyrics = { has: false, title: "", artist: "", lines: [] };

/** The time now on the window's own clock, `now` being its `Date.now()`. */
export function clockTime(clock: DeskLyricsClock, now: number): number {
  return clock.playing ? clock.time + Math.max(0, now - clock.at) / 1000 : clock.time;
}

/** A line lasts until the next starts; the last one at most this long. */
const LAST_LINE_S = 6;

/** The index of the line being sung at `time`, -1 before the first. A line starting slightly ahead counts already. */
export function lineAt(lines: readonly DeskLyricLine[], time: number, lead = 0.12): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.t <= time + lead) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** How far line `i` has been sung at `time`, from 0 to 1. */
export function lineProgress(lines: readonly DeskLyricLine[], i: number, time: number): number {
  const line = lines[i];
  if (!line) return 0;
  const span = Math.max(0.2, (lines[i + 1]?.t ?? line.t + LAST_LINE_S) - line.t);
  return Math.min(1, Math.max(0, (time - line.t) / span));
}

/** One of the two rows: its text, and how far it is filled (null: the row waits for its turn). */
export interface DeskLyricRow { text: string; fill: number | null }

/**
 * The two rows at `time`. Line i sits in the upper row when i is even and in the lower one when odd; the other row
 * shows the line after it. Before the first line the upper row has the title and the lower one the first line.
 */
export function deskRows(lyrics: DeskLyrics, time: number): [DeskLyricRow, DeskLyricRow] {
  const { lines } = lyrics;
  const heading = lyrics.artist ? `${lyrics.title} - ${lyrics.artist}` : lyrics.title;
  if (!lines.length) return [{ text: heading, fill: null }, { text: "", fill: null }];
  const i = lineAt(lines, time);
  if (i < 0) return [{ text: heading, fill: null }, { text: lines[0]!.text, fill: null }];
  const sung: DeskLyricRow = { text: lines[i]!.text, fill: lineProgress(lines, i, time) };
  const next: DeskLyricRow = { text: lines[i + 1]?.text ?? "", fill: null };
  return i % 2 === 0 ? [sung, next] : [next, sung];
}
