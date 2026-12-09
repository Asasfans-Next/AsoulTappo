// The look drawn in this window (src/uiTheme.ts): the `theme` setting, an Aulos pick shown only while the Aulos look is
// unlocked.
// The desk and the windows mirroring its state (the panel, the dou dizhu table's) work the unlock out from the save's
// collection (stores/uiThemeUnlock.ts); the todos' and the race's windows hold no collection and are told it by the
// desk (desktop/bridge.ts). Until a collection is in, the last unlock worked out on this device stands, so an unlocked
// look does not flash the default while the app starts.
import { ref, watchEffect } from "vue";
import { STANDALONE } from "../edition";
import { paintTheme, shownTheme, type ThemeRoot, type UiTheme } from "../uiTheme";
import { settings } from "./settings";

const UNLOCK_KEY = "asoultappo.aulosTheme.v1";

function readUnlock(): boolean {
  try {
    return globalThis.localStorage?.getItem(UNLOCK_KEY) === "1";
  } catch {
    return false;
  }
}

/** The Aulos look is unlocked for the save in use. */
export const themeUnlocked = ref(STANDALONE || readUnlock());

/** Sets the unlock as worked out or told; [keep] also remembers it on this device for the next start. */
export function setThemeUnlocked(unlocked: boolean, keep = false): void {
  themeUnlocked.value = STANDALONE || unlocked;
  if (!keep || STANDALONE) return;
  try {
    globalThis.localStorage?.setItem(UNLOCK_KEY, unlocked ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
}

/** The look drawn now. */
export const currentTheme = (): UiTheme => shownTheme(settings.theme, themeUnlocked.value);

/** Keeps [root] on the look drawn, at once and on every change of the setting or the unlock; returns the stop. */
export function startUiTheme(root: ThemeRoot | undefined = globalThis.document?.documentElement): () => void {
  if (!root) return () => {};
  return watchEffect(() => paintTheme(root, currentTheme()));
}
