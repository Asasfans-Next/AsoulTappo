// The radio plays in the desk window (App.vue), whatever the panel does: the panel shows the desk's player, queue,
// favourites, recent plays and settings (desktop/bridge.ts, the fm* groups) and asks the desk for every change.
// `fm(op, ...)` runs the change here on the desk and sends it there from the panel. The arguments go over IPC:
// plain data only.
import { isMirrorWindow } from "../composables/tauri";
import { requestDesktop } from "../desktop/transport";
import { libraryBase } from "../fm/account";
import { jsonRequest } from "../fm/api-core";
import type { PerformanceDTO } from "../fm/asfm";
import { playlistOps } from "../fm/library-api";
import * as favorites from "../fm/favorites-store";
import { dismissFmNotice, fmNotify } from "../fm/notify";
import * as playback from "../fm/playback";
import * as player from "../fm/player-store";
import * as recent from "../fm/recent-store";
import { retryLyrics } from "../fm/lyrics-state";
import { updateSettings } from "../fm/settings-store";
import type { DeskLyricsOp } from "./deskLyrics";
import { setPanelLyrics, setRadioDuck, setRadioHush } from "./focus";
import { joinTogether, leaveTogether, requestTogether, withdrawTogether } from "./listen";
import { together } from "./together";

/** What the lyrics window's keys do, set by the desk (radio/desk.ts). */
let lyricsOp: (op: DeskLyricsOp) => void = () => {};
export function setLyricsOpHandler(run: (op: DeskLyricsOp) => void): void {
  lyricsOp = run;
}

const OPS = {
  ...playlistOps,
  async reportTrack(track: PerformanceDTO) {
    const base = libraryBase();
    if (!base) return fmNotify("电台反馈暂不可用");
    const active = player.getCurrentTrack()?.id === track.id;
    const position = active ? ` · ${player.resolveCurrentAudioTarget(track)?.targetKey ?? ""} · 播放到 ${player.formatPlayerTime(player.fmClock.currentTimeSec)} / ${player.formatPlayerTime(player.playerState.durationSec)}` : "";
    const detail = `播放异常 · Tappo${together.joined ? " 一起听" : ""} · ${track.title} · ${track.date} · ${track.members.join("、")} · 曲库 ${player.formatPlayerTime(track.durationMs / 1000)}${position}`;
    try {
      const response = await fetch(base + "/feedback", jsonRequest("POST", {
        targetType: "fm", targetId: track.id, reason: "content_issue", detail,
      }, { credentials: "omit" }));
      fmNotify(response.ok ? `已反馈《${track.title}》的播放问题` : "反馈失败，请稍后重试");
    } catch {
      fmNotify("反馈失败，请检查网络");
    }
  },
  playCatalog: player.playCatalog,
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
  retryLyrics,
  notify: fmNotify,
  dismissNotice: dismissFmNotice,
  lyricsOp: (op: DeskLyricsOp) => lyricsOp(op),
  hush: setRadioHush,
  duck: setRadioDuck,
  panelLyrics: setPanelLyrics,
  listenJoin: joinTogether,
  listenLeave: leaveTogether,
  listenRequest: requestTogether,
  listenWithdraw: withdrawTogether,
};

/** What changes the queue or the place in it: the room decides both while listening together. */
const ROOM_DECIDES = new Set<string>([
  "playCatalog", "playQueue", "playIndex", "playPerformance", "addToQueue", "playNext", "removeFromQueue", "moveUpcomingTrack", "clearQueue",
  "nextTrack", "prevTrack", "seekTo", "setPlayMode", "playVersionAt",
]);

function runLocal(op: string, args: unknown[]): unknown {
  if (together.joined && ROOM_DECIDES.has(op)) {
    fmNotify("一起听时按点歌顺序播放，用点歌加歌");
    return undefined;
  }
  return (OPS[op as FmOp] as (...a: unknown[]) => unknown)(...args);
}
export type FmOp = keyof typeof OPS;
type Op<K extends FmOp> = (typeof OPS)[K];

/** Runs `op` on the desk; its result, once done there. */
export async function fm<K extends FmOp>(op: K, ...args: Parameters<Op<K>>): Promise<Awaited<ReturnType<Op<K>>>> {
  type Result = Awaited<ReturnType<Op<K>>>;
  if (isMirrorWindow) return requestDesktop<Result>("fm", op, ...args);
  return (await runLocal(op, args)) as Result;
}

/** The desk's side of `fm` (desktop/bridge.ts): an op the panel or the lyrics window asked for. */
export async function runFmOp(op: unknown, args: unknown[]): Promise<unknown> {
  if (typeof op !== "string" || !Object.hasOwn(OPS, op)) throw new Error(`unknown radio op: ${String(op)}`);
  return await runLocal(op, args);
}
