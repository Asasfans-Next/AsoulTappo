// The radio on the desk (App.vue), the one window that plays it: while the server names a catalog (radio/switch.ts)
// the player, the account library and the lyrics run here. The desktop lyrics window (LyricsApp.vue) is opened and
// closed from here as its setting says, and hears the lines and the clock from here.
import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { computed, effectScope, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../composables/tauri";
import { STANDALONE } from "../edition";
import { setFmLibraryAccess } from "../fm/account";
import { setFmApiBase } from "../fm/api";
import { formatPerformanceMembers } from "../fm/asfm";
import { startFmEngine } from "../fm/engine";
import { startFmLibrarySync } from "../fm/library-sync";
import { lyrics, setLyricsOpen, startFmLyrics } from "../fm/lyrics-state";
import { fmClock, getCurrentTrack, playerState } from "../fm/player-store";
import { refreshStoredSnapshots } from "../fm/snapshot-refresh";
import { activeAccount, serverFmApi, serverMainApi } from "../stores/player";
import { FM_DESK_LYRICS_SIZES, settings } from "../stores/settings";
import { clockTime, EMPTY_DESK_LYRICS, type DeskLyrics, type DeskLyricsClock, type DeskLyricsOp } from "./deskLyrics";
import { radioBossHidden, radioFocus, startRadioFocus } from "./focus";
import { startTogether } from "./listen";
import { runFmOp, setLyricsOpHandler } from "./remote";
import { radioOn } from "./switch";

/** The track's timed lines for the lyrics window and the pet's bubble; none while the lyrics are not timed. */
export const deskLyricsNow = computed<DeskLyrics>(() => {
  const track = getCurrentTrack();
  if (!track) return EMPTY_DESK_LYRICS;
  const times = lyrics.timeline.value;
  const lines = lyrics.mode.value === "synced"
    ? lyrics.parsed.value.lines.flatMap((line, i) => {
      const t = times[i];
      return t == null || !line.text.trim() ? [] : [{ t, text: line.text, words: line.words }];
    })
    : [];
  return { has: true, title: track.title, artist: formatPerformanceMembers(track), lines };
});

export function deskLyricsClockNow(): DeskLyricsClock {
  return { time: fmClock.currentTimeSec, at: Date.now(), playing: playerState.isPlaying, buffering: playerState.isLoading };
}

/** One of the lyrics keys, done here: from the lyrics window, or from the browser preview's stand-in for it. */
export function runLyricsOp(op: DeskLyricsOp): void {
  switch (op) {
    // Through the op table: listening together, the room decides the song.
    case "toggle": void runFmOp("togglePlay", []); break;
    case "next": void runFmOp("nextTrack", []); break;
    case "prev": void runFmOp("prevTrack", []); break;
    case "lock": settings.fmDeskLyricsLocked = true; break;
    case "close": settings.fmDeskLyrics = false; break;
    case "bigger": settings.fmDeskLyricsSize = Math.min(FM_DESK_LYRICS_SIZES.length - 1, settings.fmDeskLyricsSize + 1); break;
    case "smaller": settings.fmDeskLyricsSize = Math.max(0, settings.fmDeskLyricsSize - 1); break;
  }
}

export async function startRadioDesk(): Promise<() => void> {
  if (STANDALONE) return () => {};
  const scope = effectScope(true);
  const unlisten: UnlistenFn[] = [];
  let stopRunning: (() => void) | null = null;
  // The lyrics window as the desk left it: opened by the setting, closed by it (or by the window's own close).
  let lyricsShown = false;
  let closingLyrics = false;

  setLyricsOpHandler(runLyricsOp);
  setFmLibraryAccess({ base: () => serverMainApi.value, token: () => activeAccount()?.token ?? null });

  scope.run(() => {
    watch(serverFmApi, (base) => setFmApiBase(base), { immediate: true });
    watch(radioOn, (on) => {
      if (on && !stopRunning) {
        const stops = [startFmEngine(), startFmLibrarySync(), startFmLyrics(), startRadioFocus(), startTogether()];
        const refresh = new AbortController();
        void refreshStoredSnapshots(refresh.signal);
        stopRunning = () => {
          refresh.abort();
          for (const stop of stops.reverse()) stop();
        };
      } else if (!on && stopRunning) {
        stopRunning();
        stopRunning = null;
      }
    }, { immediate: true });
    // Lyrics load while something shows them: the panel's now playing, the lyrics window or the pet's bubble.
    watch(() => radioFocus.panelLyrics || settings.fmDeskLyrics || settings.fmPetLyrics, (open) => setLyricsOpen(open),
      { immediate: true });

    if (!isTauri) return;
    watch(() => radioOn.value && settings.fmDeskLyrics, (open) => {
      if (open) {
        lyricsShown = true;
        const { fmDeskLyricsX: x, fmDeskLyricsY: y } = settings;
        // Only the pair (-1, -1) is unset. Monitors above or left of the primary have negative coordinates.
        const position = x === -1 && y === -1 ? { x: null, y: null } : { x, y };
        void invoke("open_lyrics", { ...position, locked: settings.fmDeskLyricsLocked }).catch(() => {});
      } else if (lyricsShown) {
        lyricsShown = false;
        closingLyrics = true;
        void invoke("close_lyrics").catch(() => { closingLyrics = false; });
      }
    }, { immediate: true });
    watch(() => settings.fmDeskLyricsLocked, (locked) => {
      if (lyricsShown) void invoke("set_lyrics_locked", { locked }).catch(() => {});
    });
    watch(deskLyricsNow, (now) => {
      if (lyricsShown) void emitTo("lyrics", "fm:lyrics", now);
    });
    // The window runs the clock on its own between messages: one goes out when it would drift (a pause, a seek, a new
    // track, a stall), which the player's few updates a second show.
    let sent: DeskLyricsClock | null = null;
    watch(() => [fmClock.currentTimeSec, playerState.isPlaying, playerState.isLoading, lyricsShown], () => {
      if (!lyricsShown) {
        sent = null;
        return;
      }
      const now = deskLyricsClockNow();
      // Paused, any move is a seek the window cannot run into by itself: only a running clock is let drift a little.
      const slack = now.playing ? 0.06 : 0.001;
      if (sent && sent.playing === now.playing && sent.buffering === now.buffering && now.at - sent.at < 1000 && Math.abs(clockTime(sent, now.at) - now.time) < slack) return;
      sent = now;
      void emitTo("lyrics", "fm:lyrics-clock", now);
    });
  });

  if (isTauri) {
    unlisten.push(await listen<[number, number]>("lyrics:moved", ({ payload: [x, y] }) => {
      settings.fmDeskLyricsX = Math.round(x);
      settings.fmDeskLyricsY = Math.round(y);
    }, { target: "main" }));
    // Closed by the desk, nothing changes; closed some other way (the system), the setting follows.
    unlisten.push(await listen("lyrics:closed", () => {
      if (closingLyrics) closingLyrics = false;
      else if (lyricsShown) settings.fmDeskLyrics = false;
      lyricsShown = false;
    }, { target: "main" }));
    unlisten.push(await listen<boolean>("boss-key", ({ payload }) => { if (payload && settings.hidePausesRadio) radioBossHidden(); }, { target: "main" }));
  }

  return () => {
    for (const un of unlisten) un();
    scope.stop();
    stopRunning?.();
    stopRunning = null;
    setLyricsOpHandler(() => {});
    if (lyricsShown && isTauri) void invoke("close_lyrics").catch(() => {});
  };
}
