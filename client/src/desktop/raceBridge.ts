// The race's own window in the app: it keeps the settings in step with the desk's (the prices and odds are in the
// local storage the windows share, stores/economy.ts) and asks the desk for the race (stores/park.ts, parkTry). It
// loads none of the desk's network stores.
import { listen } from "@tauri-apps/api/event";
import type { Settings } from "../stores/settings";
import { setThemeUnlocked } from "../stores/uiTheme";
import { syncSettings } from "./settingsSync";
import { requestDesktop } from "./transport";

export async function initRaceWindow(): Promise<() => void> {
  const unTheme = await listen<boolean>("desktop:theme-unlocked", ({ payload }) => setThemeUnlocked(payload), { target: "race" });
  const synced = await syncSettings();
  const initial = await requestDesktop<{ settings: Settings; themeUnlocked: boolean }>("raceSync");
  synced.apply(initial.settings);
  setThemeUnlocked(initial.themeUnlocked);
  return () => { unTheme(); synced.stop(); };
}
