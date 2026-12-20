import { reactive, ref, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { isPanelWindow, isTauri } from "../composables/tauri";
import { settings } from "./settings";
import { STANDALONE } from "../edition";
export type Page = "emotes" | "resonance" | "dex" | "checkin" | "schedule" | "park" | "fm" | "room" | "cheer" | "settings";
/** The standalone edition's pages (src/edition.ts), in nav order: the backpack, the album and the settings. */
export const STANDALONE_PAGES: readonly Page[] = ["emotes", "dex", "settings"];
/** A view of a page the panel can be opened on: "tickets", the schedule's ticket folder. */
export type ScheduleView = "" | "tickets";
export const ui = reactive({
  panelOpen: false, panelMinimized: false, page: "emotes" as Page, craftTarget: "", quickOpen: false,
  /** The collection's page opens on this card filter once (the resonance page's holo collection asks for "holo", its
   *  posters for "poster"). */
  dexFilter: "" as "" | "holo" | "poster" | `photo:${string}`,
  /** The schedule page opens on this view once (the desk's ticket bubble asks for the tickets). */
  scheduleView: "" as ScheduleView,
  /**
   * The pool picked on the resonance page: a limited pool's id, or "" for the standing pool. null until one is picked:
   * the page then shows the newest running limited pool, else the standing one.
   */
  pool: null as string | null,
  /** Desk window only: the dou dizhu table's window is open and not minimized, as it last reported (desktop/bridge.ts). */
  ddzSeen: false,
  /** Panel window only: what keeps the panel's pages while it is closed (PanelApp.vue). A closed panel otherwise lets
   *  its pages go; a draw or a photocard box under way (ResonancePage.vue) and a practice board half played
   *  (park/LinkSection.vue) are put back as they were on reopening. */
  panelHeld: new Set<PanelHold>(),
});
export type PanelHold = "draw" | "practice";
/** Keeps the panel's pages while it is closed for [why], or no longer. */
export function holdPanel(why: PanelHold, on: boolean): void {
  if (on) ui.panelHeld.add(why);
  else ui.panelHeld.delete(why);
}
/** The page in the panel lies on a picture rather than on paper (panel/photo/PhotoBackdrop.vue). `dark`: it is dark under
 *  the window's keys. `whole`: it is seen by itself, over the whole panel. `banner`: a limited pool's key visual lies
 *  under the window's keys (panel/BannerStage.vue), which is dark too. `aulos`: the Aulos pool is on screen, and the
 *  sidebar takes its stage's night and its name (MainPanel.vue). `film`: that pool's film is up over the whole panel,
 *  and the page and the sidebar are gone at once. `quake`: the panel jolts for a moment as the film lands. `cut`: the
 *  panel goes dark as an old screen switched off, and stays dark (SignalSpotlight.vue). `drawNight`: a draw's reveal is
 *  up over the Aulos pool in its night (RevealScene.vue): the page and the sidebar are gone under it, and the stage
 *  spreads over the whole panel and plays on. `circus`: the 好戏开场 pool is on screen, and the sidebar is its tent's
 *  red velvet (MainPanel.vue). `opening`: a pool's own opening is up over the whole panel (its film, its PV or its key
 *  visual coming up by itself, BannerStage.vue), and a page turn's shutter gets out of its way at once (PageShutter.vue). */
export const ground = reactive({
  dark: false, whole: false, banner: false, aulos: false, film: false, quake: "" as "" | "small", cut: "" as "" | "off" | "black",
  drawNight: false, circus: false, opening: false,
});
/** A reveal's spotlight is up over the pool's stage (RevealScene.vue, StageFilm.vue): `cut` silences the stage at once,
 *  `fade` turns it down to nothing as the card's own sound comes up (an Aulos legend's), and back up after. */
export const stageHush = ref<"" | "cut" | "fade">("");
/** Asks the pool on screen to play its film again, as if it had just come on screen (SignalSpotlight.vue). */
export const stageCue = ref(0);
/** The panel is spread over its whole screen for the park's tile matching (panel/park/linkFull.ts): the face fills it
 *  edge to edge, without the sidebar. */
export const fullScreen = ref(false);
// The scratch page became part of the park: a page named the old way (from the other window, say) opens the park.
watch(() => ui.page as string, (page) => { if (page === "scratch") ui.page = "park"; }, { flush: "sync", immediate: true });
// The standalone edition: a key or a message that asks for any other page (the strip's draw key, a detail's way to
// resonance, the panel window opened on a page) opens the backpack instead.
if (STANDALONE) {
  watch(() => ui.page, (page) => { if (!STANDALONE_PAGES.includes(page)) ui.page = "emotes"; }, { flush: "sync", immediate: true });
}
/** Opens the panel on [page]: on the dex item [craftTarget], or on a view of the page ([view]). From the desk window
 *  the view waits in ui.scheduleView until the panel has it: in `panel:open` when the panel is there already, else in
 *  the desk's reply to the panel's sync as it loads (desktop/bridge.ts). */
export function openPanel(page?: Page, opts: { craftTarget?: string; view?: ScheduleView } = {}): void {
  if (page) ui.page = page;
  const desk = isTauri && !isPanelWindow;
  if (opts.craftTarget !== undefined || desk) ui.craftTarget = opts.craftTarget ?? "";
  if (opts.view !== undefined || desk) ui.scheduleView = opts.view ?? "";
  ui.panelOpen = true;
  ui.quickOpen = false;
  if (desk) void sendOpen(ui.page, ui.craftTarget, ui.scheduleView);
}
async function sendOpen(page: Page, craftTarget: string, view: ScheduleView): Promise<void> {
  const there = await invoke<boolean>("open_panel", { page, craftTarget, view });
  if (there && ui.scheduleView === view) ui.scheduleView = "";
}
export function togglePanel(): void {
  if (isTauri && !isPanelWindow) { ui.quickOpen = false; ui.scheduleView = ""; void invoke("toggle_panel"); return; }
  if (ui.panelOpen) ui.panelOpen = false;
  else openPanel();
}
/** The desk's key for the panel: brings it to the front on the page it shows, never hides it (the tray toggles it). */
export function raisePanel(): void {
  ui.quickOpen = false;
  if (isTauri && !isPanelWindow) {
    ui.scheduleView = "";
    void invoke("open_panel", {});
  }
  else openPanel();
}
export function closePanel(): void {
  ui.panelOpen = false;
  if (isPanelWindow) void invoke("hide_panel");
}

/** The browser preview's todos' window: a frame over the desk page (pet/TodoFrame.vue), where it was left. */
export const todoFrame = reactive({ open: false, x: -1, y: -1, w: 0, h: 0 });
/**
 * The todos' own window, from the desk: opened where it was left, or shown and focused when it is open already. The
 * browser preview floats the same page in a frame of the same size over the desk page.
 */
export function openTodoWindow(): void {
  ui.quickOpen = false;
  if (isTauri) {
    const placed = settings.todoX !== -1 || settings.todoY !== -1;
    void invoke("open_todo", {
      x: placed ? settings.todoX : null, y: placed ? settings.todoY : null, w: settings.todoW, h: settings.todoH, onTop: settings.todoPinned,
    })
      .catch((e: unknown) => console.warn("open_todo failed", e));
    return;
  }
  todoFrame.open = true;
}

/**
 * The browser preview's race window: a frame over the desk page (pet/RaceFrame.vue). `replay`: the finished race it
 * plays, 0 for the live one; `n` counts the openings, each a fresh start.
 */
export const raceFrame = reactive({ open: false, replay: 0, n: 0 });
/**
 * The race's own window, from the desk or the panel: the live race, or finished race [replay] played again. Opened,
 * or shown and told what to play when it is open already.
 */
export function openRaceWindow(replay = 0): void {
  ui.quickOpen = false;
  if (isTauri) {
    void invoke("open_race", { replay: replay || null }).catch((e: unknown) => console.warn("open_race failed", e));
    return;
  }
  raceFrame.replay = replay;
  raceFrame.n++;
  raceFrame.open = true;
}

/** The browser preview's dou dizhu window: a frame over the desk page (pet/DdzFrame.vue). */
export const ddzFrame = reactive({ open: false });
/**
 * The dou dizhu table's own window, from the desk or the panel: opened, or shown and focused when it is open already.
 * The browser preview floats the table in a frame of the window's size over the desk page. [auto]: opened by a deal;
 * the app then leaves it shut while the pet is hidden. Resolves to whether it was opened.
 */
export async function openDdzWindow(auto = false): Promise<boolean> {
  if (!auto) ui.quickOpen = false;
  if (isTauri) {
    return invoke<boolean>("open_ddz", { auto }).catch((e: unknown) => {
      console.warn("open_ddz failed", e);
      return false;
    });
  }
  ddzFrame.open = true;
  return true;
}
/** Closes the table's window; the game goes on without it. */
export function closeDdzWindow(): void {
  if (isTauri) {
    void invoke("close_ddz").catch((e: unknown) => console.warn("close_ddz failed", e));
    return;
  }
  ddzFrame.open = false;
}
