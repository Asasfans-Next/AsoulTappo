// Works the Aulos look's unlock out from the save's collection, in the windows that hold one: the desk, which fetches
// it, and the panel and the dou dizhu table's, which mirror it. Only the desk remembers it for the next start.
import { watch } from "vue";
import { windowLabel } from "../composables/tauri";
import { STANDALONE } from "../edition";
import { ownsCharacter } from "../items";
import { aulosThemeUnlocked } from "../uiTheme";
import { collection, status } from "./player";
import { setThemeUnlocked } from "./uiTheme";

/** Whether a save holding [owned] has the Aulos look. */
export const ownsAulosTheme = (owned: Record<string, number>, standalone = STANDALONE): boolean =>
  aulosThemeUnlocked((name) => ownsCharacter(name, owned), standalone);

/** Follows the collection from the moment a save's status is in (the collection comes with it); returns the stop. */
export function trackThemeUnlock(): () => void {
  return watch(
    () => (status.value ? ownsAulosTheme(collection.owned) : null),
    (unlocked) => { if (unlocked !== null) setThemeUnlocked(unlocked, windowLabel === "main"); },
    { immediate: true },
  );
}
