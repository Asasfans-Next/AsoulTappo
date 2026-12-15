// Works the Aulos and the circus looks' unlocks out from the save's collection, in the windows that hold one: the desk, which fetches
// it, and the panel and the dou dizhu table's, which mirror it. Only the desk remembers it for the next start.
import { watch } from "vue";
import { windowLabel } from "../composables/tauri";
import { STANDALONE } from "../edition";
import { ownsCharacter } from "../items";
import { themeUnlocksOf, type ThemeUnlocks } from "../uiTheme";
import { collection, status } from "./player";
import { setThemeUnlocks } from "./uiTheme";

/** The looks a save holding [owned] has. */
export const ownedThemes = (owned: Record<string, number>, standalone = STANDALONE): ThemeUnlocks =>
  themeUnlocksOf((name) => ownsCharacter(name, owned), standalone);

/** Whether a save holding [owned] has the Aulos look. */
export const ownsAulosTheme = (owned: Record<string, number>, standalone = STANDALONE): boolean =>
  ownedThemes(owned, standalone).aulos;

/** Follows the collection from the moment a save's status is in (the collection comes with it); returns the stop. */
export function trackThemeUnlock(): () => void {
  return watch(
    () => (status.value ? ownedThemes(collection.owned) : null),
    (unlocks) => { if (unlocks !== null) setThemeUnlocks(unlocks, windowLabel === "main"); },
    { immediate: true },
  );
}
