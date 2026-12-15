// The race's own window in the app: it keeps the settings in step with the desk's (the prices and odds are in the
// local storage the windows share, stores/economy.ts) and asks the desk for the race (stores/park.ts, parkTry). It
// loads none of the desk's network stores.
import { listen } from "@tauri-apps/api/event";
import type { Settings } from "../stores/settings";
import { setThemeUnlocks } from "../stores/uiTheme";
import type { ThemeUnlocks } from "../uiTheme";
import { syncSettings } from "./settingsSync";
import { requestDesktop } from "./transport";

export async function initRaceWindow(): Promise<() => void> {
  const unTheme = await listen<ThemeUnlocks>("desktop:theme-unlocked", ({ payload }) => setThemeUnlocks(payload), { target: "race" });
  const synced = await syncSettings();
  const initial = await requestDesktop<{ settings: Settings; themeUnlocks: ThemeUnlocks }>("raceSync");
  synced.apply(initial.settings);
  setThemeUnlocks(initial.themeUnlocks);
  return () => { unTheme(); synced.stop(); };
}
