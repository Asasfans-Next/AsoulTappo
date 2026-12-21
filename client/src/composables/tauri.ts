import { invoke, Channel } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isAllowedLiveUrl } from "../calendar/links";
import { STANDALONE } from "../edition";
import type { HitRect } from "../hit";
import type { OtaReleaseOffer, ShellUpdateInfo, UpdateProgressEvent } from "../otaContract";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const windowParam = typeof window !== "undefined" ? new URLSearchParams(window.location?.search ?? "").get("window") : null;
export const isPanelWindow = isTauri && windowParam === "panel";
/** The todos' own window (`?window=todo`): a window of the app, or in the browser preview a frame over the desk page (pet/TodoFrame.vue). */
export const isTodoWindow = windowParam === "todo";
/** The race's own window (`?window=race`), in the app only: the browser preview shows it over the desk page (pet/RaceFrame.vue). */
export const isRaceWindow = isTauri && windowParam === "race";
/** The dou dizhu table's own window (`?window=ddz`), in the app only: the browser preview shows it over the desk page (pet/DdzFrame.vue). */
export const isDdzWindow = isTauri && windowParam === "ddz";
/** The radio's lyrics over the desktop (`?window=lyrics`), in the app only (src-tauri/src/lib.rs, open_lyrics). */
export const isLyricsWindow = isTauri && windowParam === "lyrics";
/**
 * A window that mirrors the desk's state and sends its actions there (desktop/bridge.ts): the panel and the table's
 * window. Only the desk talks to the servers.
 */
export const isMirrorWindow = isPanelWindow || isDdzWindow;
/** This window's label in the app: the desk overlay is "main". */
export const windowLabel = isPanelWindow ? "panel" : isTauri && isTodoWindow ? "todo" : isRaceWindow ? "race" : isDdzWindow ? "ddz"
  : isLyricsWindow ? "lyrics" : "main";
export type WindowLabel = typeof windowLabel;

export type MouseButton = "left" | "right" | "middle" | "other";
/**
 * Privacy-filtered input events from the Rust hook (src-tauri/src/input.rs). No key identity. Windows key and
 * button edges say whether other software sent them.
 */
export type InputEvent =
  | { kind: "key_down"; injected?: boolean }
  | { kind: "key_up"; injected?: boolean }
  | { kind: "mouse_down"; button: MouseButton; injected?: boolean }
  | { kind: "mouse_up"; button: MouseButton; injected?: boolean }
  | { kind: "mouse_move"; dx: number; dy: number };

/**
 * Subscribe to global input events. In Tauri these come from the Rust global
 * hook; in a plain browser (npm run dev) we fall back to DOM events so the UI
 * can be developed without the desktop shell.
 */
export async function listenInput(cb: (e: InputEvent) => void): Promise<() => void> {
  if (isTauri) {
    // Broadcasts reach every listener. A main-only activity pulse needs a window-scoped listener.
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().listen<InputEvent>("input", (ev) => cb(ev.payload));
  }
  const down = new Set<string>();
  let last: { x: number; y: number } | null = null;
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select")) return;
    if (down.has(e.code)) return;
    down.add(e.code);
    cb({ kind: "key_down" });
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (down.delete(e.code)) cb({ kind: "key_up" });
  };
  const btn = (b: number): MouseButton => (b === 0 ? "left" : b === 2 ? "right" : b === 1 ? "middle" : "other");
  const onDown = (e: MouseEvent) => cb({ kind: "mouse_down", button: btn(e.button) });
  const onUp = (e: MouseEvent) => cb({ kind: "mouse_up", button: btn(e.button) });
  const onMove = (e: MouseEvent) => {
    if (last) cb({ kind: "mouse_move", dx: e.clientX - last.x, dy: e.clientY - last.y });
    last = { x: e.clientX, y: e.clientY };
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("mousedown", onDown);
  window.addEventListener("mouseup", onUp);
  window.addEventListener("mousemove", onMove);
  return () => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("mousedown", onDown);
    window.removeEventListener("mouseup", onUp);
    window.removeEventListener("mousemove", onMove);
  };
}

export type TrayAction = "toggle-panel" | "open-panel" | "raise-panel" | "open-schedule" | "toggle-click-through" | "reset-position" |
  "toggle-capture" | "toggle-pomodoro";

export async function listenTray(cb: (a: TrayAction) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  const unlisten = await listen<TrayAction>("tray", (ev) => cb(ev.payload));
  // A second start of the program (Windows) is passed on only from here, once someone hears it.
  void invoke("watch_second_start").catch((e: unknown) => console.warn("watch_second_start failed", e));
  return unlisten;
}

/** An emote key was pressed: the place of the quick emote it stands for, from 1. */
export async function listenEmoteKey(cb: (place: number) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen<number>("emote-key", (ev) => cb(ev.payload));
}

/** Windows: whether the pet runs as administrator, whether this account could, and the player's choice. */
export interface AdminStatus { supported: boolean; elevated: boolean; canElevate: boolean; runAsAdmin: boolean }
export async function adminStatus(): Promise<AdminStatus | null> {
  if (!isTauri) return null;
  try {
    return await invoke<AdminStatus>("admin_status");
  } catch {
    return null;
  }
}
/**
 * Turns "start as administrator" on or off: "on" / "off", or "restarting" while the app restarts through UAC.
 * Rejects with "cancelled" when UAC was declined and "unavailable" when this account cannot run as administrator.
 */
export const setRunAsAdmin = (enabled: boolean) => invoke<"on" | "off" | "restarting">("set_run_as_admin", { enabled });

/** Start at login, read back from the system; `needsMove`: macOS runs this copy from a disk image or a download. */
export interface AutostartStatus { supported: boolean; enabled: boolean; needsMove: boolean }
export async function autostartStatus(): Promise<AutostartStatus | null> {
  if (!isTauri) return null;
  try {
    return await invoke<AutostartStatus>("autostart_status");
  } catch {
    return null;
  }
}
/** Rejects with "move" (copy runs from a disk image) or "approval" (turned off in System Settings, now opened). */
export const setAutostart = (enabled: boolean) => invoke<AutostartStatus>("set_autostart", { enabled });

/** An elevated program stayed in front, so its keys and clicks cannot reach the pet; `by` is null once they can again. */
export interface InputBlocked { by: string | null; canElevate: boolean }
export async function listenInputBlocked(cb: (b: InputBlocked) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen<InputBlocked>("input-blocked", (ev) => cb(ev.payload));
}

/**
 * macOS: called with true while the hook lacks Input Monitoring and Accessibility, false once either is granted.
 * Reports the current state first, then each change.
 */
export async function listenInputAccess(cb: (missing: boolean) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  const un = await listen<boolean>("input-access", (ev) => cb(ev.payload));
  try {
    cb(await invoke<boolean>("input_access_missing"));
  } catch {
    /* older shell without the command */
  }
  return un;
}
/** Opens the Input Monitoring page of System Settings. */
export const openInputSettings = () => call("open_input_settings", {});

/** The todos' window was moved to [x], [y] (its top left corner, screen pixels). */
export async function listenTodoMoved(cb: (x: number, y: number) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen<[number, number]>("todo:moved", ({ payload: [x, y] }) => cb(x, y), { target: "main" });
}

/** A mouse press that fell through the overlay onto another window. */
export async function listenOutsideClick(cb: () => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen("outside-click", () => cb());
}

async function call(cmd: string, args: Record<string, unknown>): Promise<void> {
  if (!isTauri) return;
  try {
    await invoke(cmd, args);
  } catch (e) {
    console.warn(`${cmd} failed`, e);
  }
}

export const setClickThrough = (enabled: boolean) => call("set_click_through", { enabled });
export const setAlwaysOnTop = (enabled: boolean) => call("set_always_on_top", { enabled });
/** Toggles whether the app appears in the macOS Dock. */
export const setDockIconVisibility = (visible: boolean, restoreFocus = false) =>
  call("set_dock_icon_visibility", { visible, restoreFocus });
/** Toggles whether the app shows an icon in the macOS menu bar. */
export const setTrayIconVisibility = (visible: boolean) => call("set_tray_icon_visibility", { visible });
/** The panel window's drawn size (`panelSize` × PANEL_BASE): an open panel takes it at once, a closed one when it is next shown. */
export const setPanelScale = (scale: number) => call("set_panel_scale", { scale });
/** The panel's page size with its proportions unlocked, its window then stretched by its edges; null locks them
 *  (lib.rs `set_panel_page`, shells after 1.3.1). */
export const setPanelPage = (page: [number, number] | null) => call("set_panel_page", { page });
/** Whether the shell can stretch the panel (lib.rs `panel_page_now`; shells up to 1.3.1 have no such command). */
export async function canStretchPanel(): Promise<boolean> {
  if (!isTauri) return false;
  try {
    await invoke("panel_page_now");
    return true;
  } catch {
    return false;
  }
}
/** The page size the player stretched the panel to, once the drag of its edges ends (lib.rs `panel_resized`). */
export async function listenPanelPage(cb: (w: number, h: number) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen<[number, number]>("panel:page", ({ payload: [w, h] }) => cb(w, h), { target: "main" });
}
/** Spreads the panel window over its whole screen or puts it back (lib.rs `set_panel_fullscreen`); answers whether it
 *  covers its screen now. */
export async function setPanelFullscreen(on: boolean): Promise<boolean> {
  if (!isPanelWindow) return false;
  try {
    return await invoke<boolean>("set_panel_fullscreen", { on });
  } catch (e) {
    console.warn("set_panel_fullscreen failed", e);
    return false;
  }
}
/** The shell put the panel back from its whole screen as it hid it (`panel:fullscreen`). */
export async function listenPanelFullscreen(cb: (on: boolean) => void): Promise<UnlistenFn> {
  return listen<boolean>("panel:fullscreen", ({ payload }) => cb(payload), { target: "panel" });
}
/**
 * What a global shortcut does: hide the pet and the panel, flip click-through, move the pet to the next monitor, or
 * play the quick emote at a place.
 */
export type HotkeySlot = "hide" | "click-through" | "next-monitor" | `emote-${number}`;
/** Registers [keys] for [slot] ("" removes it); rejects with the system's refusal, or "taken" by another slot. */
export const setHotkey = (slot: HotkeySlot, keys: string): Promise<void> =>
  (isTauri ? invoke<void>("set_hotkey", { slot, keys }) : Promise.resolve());
/**
 * Areas of the overlay (CSS px) that take the mouse; everything else lets clicks through. With click-through on only
 * the ones marked `keep` do.
 * `scale` is the page's device pixel ratio, used to turn CSS px into screen pixels.
 */
export const setHitRegions = (rects: HitRect[], scale: number) => call("set_hit_regions", { rects, scale });
/** Keep the overlay clickable while something is being dragged. */
export const setDragging = (active: boolean) => call("set_dragging", { active });

let lastPopupOpen: boolean | null = null;
/** Tell the Rust hook whether any desk popup needs `outside-click` events. */
export function setPopupOpen(open: boolean): void {
  if (!isTauri || lastPopupOpen === open) return;
  lastPopupOpen = open;
  void invoke("set_popup_open", { open }).catch(() => {});
}

let lastMouseActive: boolean | null = null;
/** Tell the Rust hook whether this window currently consumes `mouse_move` events. */
export function setMouseActive(active: boolean): void {
  if (!isTauri || lastMouseActive === active) return;
  lastMouseActive = active;
  void invoke("set_mouse_active", { label: windowLabel, active }).catch(() => {});
}

/** Where the exported log went: the desktop, or the downloads folder when that failed. */
export interface ExportedLog { path: string; desktop: boolean }

/** Copies the log next to the player (desktop, else downloads) and shows it in the file manager. */
export async function exportLog(): Promise<ExportedLog> {
  if (!isTauri) throw new Error("not in the desktop app");
  await flushLog();
  return invoke<ExportedLog>("export_log");
}

/** The latest part of the log, for a feedback sent with it; "" outside the desktop app. */
export async function logTail(): Promise<string> {
  if (!isTauri) return "";
  await flushLog();
  return invoke<string>("log_tail");
}

const LOG_LINES_PER_MINUTE = 30;
let logCap = LOG_LINES_PER_MINUTE;
let logMinute = 0;
let logLines = 0;
let lastLogLine = "";
let lastLog = { tag: "", msg: "" };
let logRepeats = 0;
/** The last write on its way to the native log. */
let logWriting: Promise<unknown> = Promise.resolve();

/**
 * Writes the repeats of the last line still counted (they are otherwise written with the next line) and waits for the
 * writes so far: what reads the log next has them.
 */
async function flushLog(): Promise<void> {
  if (logRepeats > 0) {
    const { tag, msg } = lastLog;
    const count = logRepeats;
    logRepeats = 0;
    logLines += 1;
    logWriting = invoke("write_log", { tag, msg: `${msg} (${count} more since the last line)` }).catch(() => {});
  }
  await logWriting;
}

/**
 * Appends a line to the exportable log (tag `web:<tag>`); at most 30 a minute (240 in the debug build).
 * Consecutive repeats within the same minute are counted instead of written one by one, and reported on the next line
 * (or before the log is read back: `exportLog`, `logTail`).
 */
export function writeLog(tag: string, msg: string): void {
  if (!isTauri) return;
  const now = Date.now();
  const freshMinute = now - logMinute >= 60_000;
  if (freshMinute) {
    logMinute = now;
    logLines = 0;
  }
  const line = `${tag}\n${msg}`;
  if (line === lastLogLine && !freshMinute) {
    logRepeats += 1;
    return;
  }
  if (logLines >= logCap) return;
  const out = logRepeats === 0
    ? msg
    : line === lastLogLine
      ? `${msg} (${logRepeats} more since the last line)`
      : `${msg} (previous line repeated ${logRepeats}x)`;
  logLines += 1;
  lastLogLine = line;
  lastLog = { tag, msg };
  logRepeats = 0;
  logWriting = invoke("write_log", { tag, msg: out }).catch(() => {});
}

/** Whether this is the debug build for testers; there the page logs more and the per-minute cap is higher. */
export async function debugLogEnabled(): Promise<boolean> {
  if (!isTauri) return false;
  try {
    const on = await invoke<boolean>("debug_log");
    if (on) logCap = 240;
    return on;
  } catch {
    return false;
  }
}

/**
 * A notice from the system; whether it went out. The app sends it through tauri-plugin-notification (src/lib.rs); the
 * browser preview uses the page's notifications and asks for permission first.
 */
export async function notify(title: string, body: string): Promise<boolean> {
  if (isTauri) {
    try {
      await invoke("notify", { title, body });
      return true;
    } catch {
      return false;
    }
  }
  if (typeof Notification === "undefined") return false;
  const allowed = Notification.permission === "granted" || (await Notification.requestPermission()) === "granted";
  if (allowed) new Notification(title, { body });
  return allowed;
}

/** Opens one of the About links (repository, author's space, mail) outside the app. */
export function openAboutLink(url: string): void {
  if (isTauri) void invoke("open_about_link", { url });
  else window.open(url, "_blank", "noopener");
}

const describe = (reason: unknown) => (reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason));

/** Opens an allowlisted external live/calendar link (Bilibili live room, dynamic, replay search) outside the app. */
export async function openLiveLink(url: string): Promise<boolean> {
  if (STANDALONE || !isAllowedLiveUrl(url)) return false;
  const clean = url.trim();
  if (isTauri) {
    try {
      await invoke("open_live_link", { url: clean });
      return true;
    } catch (e) {
      writeLog("link", `open_live_link failed: ${describe(e)}`);
      return false;
    }
  }
  if (typeof window === "undefined" || typeof window.open !== "function") return false;
  window.open(clean, "_blank", "noopener,noreferrer");
  return true;
}

/**
 * Puts text on the system clipboard. The desktop app writes it natively: WebKit refuses
 * `navigator.clipboard` on the click that first focuses the panel's web view. A failure is logged and rethrown.
 */
export async function copyText(text: string): Promise<void> {
  try {
    if (!isTauri) return await navigator.clipboard.writeText(text);
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    await writeText(text);
  } catch (e) {
    writeLog("panel", `copy failed: ${describe(e)}`);
    throw e;
  }
}

/**
 * What every window does first: uncaught errors go to the exportable log tagged [kind], and the webview's
 * own context menu (reload, inspect) is left out of the app; text fields keep theirs for paste.
 */
export function prepareWindow(kind: string): void {
  window.addEventListener("error", (e) => writeLog(kind, `error: ${e.message} at ${e.filename}:${e.lineno}:${e.colno}`));
  window.addEventListener("unhandledrejection", (e) => writeLog(kind, `unhandled rejection: ${describe(e.reason)}`));
  if (import.meta.env.DEV) return;
  window.addEventListener("contextmenu", (e) => {
    if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault();
  });
}

// ---- updater & incremental frontend OTA bridge (online desktop edition only) ----

export async function getShellUpdateInfo(): Promise<ShellUpdateInfo | null> {
  if (!isTauri || STANDALONE) return null;
  try {
    return await invoke<ShellUpdateInfo>("shell_update_info");
  } catch {
    return null;
  }
}

export async function prepareShellUpdate(
  version: string,
  onProgress?: (event: UpdateProgressEvent) => void,
): Promise<boolean> {
  if (!isTauri || STANDALONE) return false;
  const onEvent = new Channel<UpdateProgressEvent>();
  if (onProgress) onEvent.onmessage = onProgress;
  return invoke<boolean>("prepare_shell_update", { version, onEvent });
}

export async function applyShellUpdate(
  version: string,
  onProgress?: (event: UpdateProgressEvent) => void,
): Promise<boolean> {
  if (!isTauri || STANDALONE) return false;
  const onEvent = new Channel<UpdateProgressEvent>();
  if (onProgress) onEvent.onmessage = onProgress;
  return invoke<boolean>("apply_shell_update", { version, onEvent });
}

export async function prepareOtaUpdate(
  offer: OtaReleaseOffer,
  onProgress?: (event: UpdateProgressEvent) => void,
): Promise<boolean> {
  if (!isTauri || STANDALONE) return false;
  const onEvent = new Channel<UpdateProgressEvent>();
  if (onProgress) onEvent.onmessage = onProgress;
  return invoke<boolean>("prepare_ota_update", { offer, onEvent });
}

export async function confirmOtaHealth(): Promise<boolean> {
  if (!isTauri || STANDALONE) return false;
  try {
    return await invoke<boolean>("confirm_ota_health");
  } catch {
    return false;
  }
}

export async function reportOtaFatal(reason: string): Promise<boolean> {
  if (!isTauri || STANDALONE) return false;
  try {
    return await invoke<boolean>("report_ota_fatal", { reason });
  } catch {
    return false;
  }
}

export async function revokeOtaVersions(versions: string[]): Promise<boolean> {
  if (!isTauri || STANDALONE || !versions.length) return false;
  try {
    return await invoke<boolean>("revoke_ota_versions", { versions });
  } catch {
    return false;
  }
}
