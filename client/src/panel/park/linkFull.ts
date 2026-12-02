// The park's tile matching played large: the panel window spread over its whole screen (lib.rs `set_panel_fullscreen`),
// its face edge to edge without the sidebar (MainPanel.vue). In the browser preview the panel spreads over the page
// instead. It goes back with its key, with Escape (MainPanel.vue), as the page or the park's tab changes, as the stall
// is let go, and when the shell hides the panel (`panel:fullscreen`).
import { watch } from "vue";
import { isPanelWindow, listenPanelFullscreen, setPanelFullscreen } from "../../composables/tauri";
import { fullScreen, ui } from "../../stores/ui";
import { parkTab } from "./band";

/** The board's largest cell pitch over the whole screen (LinkBoard's own is for the panel). */
export const FULL_PITCH = 120;

let asked = 0;

/** Spreads the panel over its whole screen, or puts it back. The page goes back at once; it goes full only once the
 *  window does, and the last ask wins. */
export async function setLinkFull(on: boolean): Promise<void> {
  const ask = ++asked;
  if (!isPanelWindow) {
    fullScreen.value = on;
    return;
  }
  if (!on) fullScreen.value = false;
  const now = await setPanelFullscreen(on);
  if (ask === asked) fullScreen.value = now;
}

watch(() => ui.page !== "park" || parkTab.value !== "link", (away) => {
  if (away && fullScreen.value) void setLinkFull(false);
});

if (isPanelWindow) {
  void listenPanelFullscreen((on) => {
    if (on) return;
    asked += 1;
    fullScreen.value = false;
  });
}
