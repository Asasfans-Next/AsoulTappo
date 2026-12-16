// The look drawn in this window (src/uiTheme.ts): the `theme` setting, an Aulos or a circus pick shown only while that
// look is unlocked.
// The desk and the windows mirroring its state (the panel, the dou dizhu table's) work the unlock out from the save's
// collection (stores/uiThemeUnlock.ts); the todos' and the race's windows hold no collection and are told it by the
// desk (desktop/bridge.ts). Until a collection is in, the last unlock worked out on this device stands, so an unlocked
// look does not flash the default while the app starts.
import { ref, watchEffect } from "vue";
import { STANDALONE } from "../edition";
import { paintTheme, shownTheme, type ThemeRoot, type ThemeUnlocks, type UiTheme } from "../uiTheme";
import { settings } from "./settings";

/** Where each look's unlock is remembered on this device. */
const UNLOCK_KEYS: Record<keyof ThemeUnlocks, string> = { aulos: "asoultappo.aulosTheme.v1", circus: "asoultappo.circusTheme.v1" };

function readUnlock(look: keyof ThemeUnlocks): boolean {
  try {
    return globalThis.localStorage?.getItem(UNLOCK_KEYS[look]) === "1";
  } catch {
    return false;
  }
}

/** The looks unlocked for the save in use. */
export const themeUnlocks = ref<ThemeUnlocks>({ aulos: STANDALONE || readUnlock("aulos"), circus: STANDALONE || readUnlock("circus") });

/** Sets the unlocks as worked out or told; [keep] also remembers them on this device for the next start. */
export function setThemeUnlocks(unlocks: ThemeUnlocks, keep = false): void {
  themeUnlocks.value = { aulos: STANDALONE || unlocks.aulos, circus: STANDALONE || unlocks.circus };
  if (!keep || STANDALONE) return;
  try {
    for (const look of ["aulos", "circus"] as const) globalThis.localStorage?.setItem(UNLOCK_KEYS[look], unlocks[look] ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
}

/** A pool whose stage brings its own look while it is shown in this window, whatever the setting or the unlock: the
 *  好戏开场 pool brings the circus look (panel/BannerStage.vue). */
export const poolLook = ref<UiTheme | null>(null);

/** The look drawn now. */
export const currentTheme = (): UiTheme => poolLook.value ?? shownTheme(settings.theme, themeUnlocks.value);

/** Keeps [root] on the look drawn, at once and on every change of the setting or the unlock; returns the stop. */
export function startUiTheme(root: ThemeRoot | undefined = globalThis.document?.documentElement): () => void {
  if (!root) return () => {};
  return watchEffect(() => paintTheme(root, currentTheme()));
}
