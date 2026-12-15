// The radio plays in the desk window (App.vue), whatever the panel does: the panel shows the desk's player, queue,
// favourites, recent plays and settings (desktop/bridge.ts, the fm* groups) and asks the desk for every change.
// `fm(op, ...)` runs the change here on the desk and sends it there from the panel. The arguments go over IPC:
// plain data only.
import { isMirrorWindow } from "../composables/tauri";
import { requestDesktop } from "../desktop/transport";
import * as favorites from "../fm/favorites-store";
import { dismissFmNotice, fmNotify } from "../fm/notify";
import * as playback from "../fm/playback";
import * as player from "../fm/player-store";
import * as recent from "../fm/recent-store";
import { updateSettings } from "../fm/settings-store";
import type { DeskLyricsOp } from "./deskLyrics";
import { setPanelLyrics, setRadioHush } from "./focus";

/** What the lyrics window's keys do, set by the desk (radio/desk.ts). */
let lyricsOp: (op: DeskLyricsOp) => void = () => {};
export function setLyricsOpHandler(run: (op: DeskLyricsOp) => void): void {
  lyricsOp = run;
}

const OPS = {
  playQueue: player.playQueue,
  playIndex: player.playIndex,
  playPerformance: player.playPerformance,
  addToQueue: player.addToQueue,
  playNext: player.playNext,
  removeFromQueue: player.removeFromQueue,
  moveUpcomingTrack: player.moveUpcomingTrack,
  clearQueue: player.clearQueue,
  togglePlay: player.togglePlay,
  pause: player.pause,
  nextTrack: player.nextTrack,
  prevTrack: player.prevTrack,
  seekTo: player.seekTo,
  setVolume: player.setVolume,
  toggleMute: player.toggleMute,
  setPlayMode: player.setPlayMode,
  toggleLoudnessEnabled: player.toggleLoudnessEnabled,
  setPreferredAudioSource: player.setPreferredAudioSource,
  choosePlaybackSource: player.choosePlaybackSource,
  playVersionAt: player.playVersionAt,
  retryPlayback: playback.retryPlayback,
  resumeAudioOutput: playback.resumeAudioOutput,
  cycleAudioSource: playback.cycleAudioSource,
  toggleFavorite: favorites.toggleFavoriteWithNotice,
  removeFavorite: favorites.removeFavorite,
  undoFavorite: favorites.undoFavorite,
  retryFavorites: favorites.retryFavorites,
  mergeLocalFavorites: favorites.mergeLocalFavorites,
  clearLocalFavorites: favorites.clearLocalFavorites,
  loadRecent: recent.loadRecent,
  removeRecent: recent.removeRecent,
  clearRecent: recent.clearRecent,
  setHistoryEnabled: recent.setHistoryEnabled,
  updateSettings,
  notify: fmNotify,
  dismissNotice: dismissFmNotice,
  lyricsOp: (op: DeskLyricsOp) => lyricsOp(op),
  hush: setRadioHush,
  panelLyrics: setPanelLyrics,
};
export type FmOp = keyof typeof OPS;
type Op<K extends FmOp> = (typeof OPS)[K];

/** Runs `op` on the desk; its result, once done there. */
export async function fm<K extends FmOp>(op: K, ...args: Parameters<Op<K>>): Promise<Awaited<ReturnType<Op<K>>>> {
  type Result = Awaited<ReturnType<Op<K>>>;
  if (isMirrorWindow) return requestDesktop<Result>("fm", op, ...args);
  return (await (OPS[op] as (...a: unknown[]) => unknown)(...args)) as Result;
}

/** The desk's side of `fm` (desktop/bridge.ts): an op the panel or the lyrics window asked for. */
export async function runFmOp(op: unknown, args: unknown[]): Promise<unknown> {
  if (typeof op !== "string" || !Object.hasOwn(OPS, op)) throw new Error(`unknown radio op: ${String(op)}`);
  return await (OPS[op as FmOp] as (...a: unknown[]) => unknown)(...args);
}
