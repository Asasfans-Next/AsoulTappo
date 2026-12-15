import { createApp } from "vue";
import "./ui/tokens.css";
import { isDdzWindow, isLyricsWindow, isPanelWindow, isRaceWindow, isTodoWindow, prepareWindow } from "./composables/tauri";
import { startActivity } from "./stores/activity";
import { startUiTheme } from "./stores/uiTheme";

const kind = isPanelWindow ? "panel" : isTodoWindow ? "todo" : isRaceWindow ? "race" : isDdzWindow ? "ddz"
  : isLyricsWindow ? "lyrics" : "desk";
prepareWindow(kind);
// The look follows the settings from the first frame; the unlock comes in with the collection or from the desk.
startUiTheme();

// One function per import. As the two arms of one conditional, the minifier folds them into a single
// preload call and the build gives both windows the desk's style sheets: the panel then has no frame.
const roots = {
  panel: () => import("./PanelApp.vue"), todo: () => import("./TodoApp.vue"), race: () => import("./RaceApp.vue"),
  ddz: () => import("./DdzApp.vue"), lyrics: () => import("./LyricsApp.vue"), desk: () => import("./App.vue"),
};

async function main() {
  // Each window loads its own root only; the import runs while the desk state is fetched.
  const root = roots[kind]();
  // The todos' window holds the list and the settings only: the desk's bridge would load the network stores.
  if (kind === "todo") {
    const { initTodoWindow } = await import("./desktop/todoBridge");
    const stop = await initTodoWindow();
    window.addEventListener("beforeunload", stop, { once: true });
    createApp((await root).default).mount("#app");
    return;
  }
  // The race's window holds the settings only, and asks the desk for the race.
  if (kind === "race") {
    const { initRaceWindow } = await import("./desktop/raceBridge");
    const stop = await initRaceWindow();
    window.addEventListener("beforeunload", stop, { once: true });
    createApp((await root).default).mount("#app");
    return;
  }
  // The radio's lyrics window holds the settings only and hears the lines from the desk, which plays.
  if (kind === "lyrics") {
    const { initLyricsWindow } = await import("./desktop/lyricsBridge");
    const stop = await initLyricsWindow();
    window.addEventListener("beforeunload", stop, { once: true });
    createApp((await root).default).mount("#app");
    return;
  }
  // The desk, and the windows that mirror it (the panel, the dou dizhu table's): the table is drawn once the desk's
  // state is in.
  const { initDesktop } = await import("./desktop/bridge");
  const { trackThemeUnlock } = await import("./stores/uiThemeUnlock");
  const stopActivity = await startActivity();
  const stop = await initDesktop();
  const stopTheme = trackThemeUnlock();
  window.addEventListener("beforeunload", () => { stopActivity(); stop(); stopTheme(); }, { once: true });
  createApp((await root).default).mount("#app");
}
void main();
