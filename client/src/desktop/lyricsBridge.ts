// The radio's lyrics window in the app: it hears the track's lines (`fm:lyrics`) and its clock (`fm:lyrics-clock`)
// from the desk, which plays, and keeps the settings in step with the desk's. Its keys go to the desk as `fm`
// requests. It loads none of the desk's network stores.
import { listen } from "@tauri-apps/api/event";
import { shallowRef } from "vue";
import { EMPTY_DESK_LYRICS, type DeskLyrics, type DeskLyricsClock, type DeskLyricsOp } from "../radio/deskLyrics";
import type { Settings } from "../stores/settings";
import { setThemeUnlocks } from "../stores/uiTheme";
import type { ThemeUnlocks } from "../uiTheme";
import { syncSettings } from "./settingsSync";
import { requestDesktop } from "./transport";

export const deskLyrics = shallowRef<DeskLyrics>(EMPTY_DESK_LYRICS);
export const deskLyricsClock = shallowRef<DeskLyricsClock>({ time: 0, at: Date.now(), playing: false });

/** One of the window's keys, done by the desk. */
export function deskLyricsOp(op: DeskLyricsOp): Promise<void> {
  return requestDesktop("fm", "lyricsOp", op);
}

export async function initLyricsWindow(): Promise<() => void> {
  const unLyrics = await listen<DeskLyrics>("fm:lyrics", ({ payload }) => { deskLyrics.value = payload; }, { target: "lyrics" });
  // The windows share the machine's clock: the desk's `at` holds here as it is.
  const unClock = await listen<DeskLyricsClock>("fm:lyrics-clock", ({ payload }) => { deskLyricsClock.value = payload; },
    { target: "lyrics" });
  const unTheme = await listen<ThemeUnlocks>("desktop:theme-unlocked", ({ payload }) => setThemeUnlocks(payload), { target: "lyrics" });
  const synced = await syncSettings();
  const initial = await requestDesktop<{ settings: Settings; themeUnlocks: ThemeUnlocks; lyrics: DeskLyrics; clock: DeskLyricsClock }>(
    "lyricsSync");
  synced.apply(initial.settings);
  setThemeUnlocks(initial.themeUnlocks);
  deskLyrics.value = initial.lyrics;
  deskLyricsClock.value = initial.clock;
  return () => { unLyrics(); unClock(); unTheme(); synced.stop(); };
}
