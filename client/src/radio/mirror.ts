// What of the radio the panel mirrors from the desk (desktop/bridge.ts): the player without its clock, the queue, the
// account library and the settings, the lyrics and the notices. The clock goes on its own (`desktop:fm-clock`), a few
// times a second while the panel is up. The panel's own layers (now playing, the queue, the video target) stay out.
import { fmAccount } from "../fm/account";
import { favoritesState } from "../fm/favorites-store";
import { lyricsState } from "../fm/lyrics-state";
import { fmNotices } from "../fm/notify";
import { playbackState } from "../fm/playback";
import { fmClock, playerState } from "../fm/player-store";
import { recentState } from "../fm/recent-store";
import { settings as fmSettings } from "../fm/settings-store";
import { sourceDecisions } from "../fm/source-preference";
import { together } from "./together";

type PlayerFields = Omit<typeof playerState, "queue" | "lyricsOpen" | "queueOpen" | "biliModal">;

function playerFields(): PlayerFields {
  const { queue: _queue, lyricsOpen: _lyrics, queueOpen: _queueOpen, biliModal: _bili, ...rest } = playerState;
  return rest;
}

export const fmMirrorSources = {
  fmPlayer: () => ({ state: playerFields(), playback: playbackState, decisions: sourceDecisions }),
  fmQueue: () => playerState.queue,
  fmLibrary: () => ({ favorites: favoritesState, recent: recentState, auth: fmAccount.auth, settings: fmSettings }),
  fmLyrics: () => ({ data: lyricsState.data, status: lyricsState.status, candidate: lyricsState.candidate }),
  fmNotices: () => [...fmNotices],
  fmTogether: () => together,
};
type Sources = typeof fmMirrorSources;
export type FmMirror = { [K in keyof Sources]: ReturnType<Sources[K]> };

function replaceRecord<T>(target: Record<string, T>, next: Record<string, T>) {
  for (const key of Object.keys(target)) if (!(key in next)) delete target[key];
  Object.assign(target, next);
}

/** The panel's side: what came from the desk, in place. The queue before the player, which points into it. */
export function applyFmMirror(s: Partial<FmMirror>): void {
  if (s.fmQueue) playerState.queue = s.fmQueue;
  if (s.fmPlayer) {
    Object.assign(playerState, s.fmPlayer.state);
    Object.assign(playbackState, s.fmPlayer.playback);
    replaceRecord(sourceDecisions, s.fmPlayer.decisions);
  }
  if (s.fmLibrary) {
    Object.assign(favoritesState, s.fmLibrary.favorites);
    Object.assign(recentState, s.fmLibrary.recent);
    fmAccount.auth = s.fmLibrary.auth;
    Object.assign(fmSettings, s.fmLibrary.settings);
  }
  if (s.fmLyrics) Object.assign(lyricsState, s.fmLyrics);
  if (s.fmNotices) fmNotices.splice(0, fmNotices.length, ...s.fmNotices);
  if (s.fmTogether) {
    const { tracks, ...rest } = s.fmTogether;
    Object.assign(together, rest);
    replaceRecord(together.tracks, tracks);
  }
}

export interface FmClockMessage { currentTimeSec: number; bufferedSec: number }

export function fmClockMessage(): FmClockMessage {
  return { currentTimeSec: fmClock.currentTimeSec, bufferedSec: fmClock.bufferedSec };
}

export function applyFmClock(clock: FmClockMessage): void {
  Object.assign(fmClock, clock);
}
