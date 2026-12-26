import { reactive, watch } from "vue";
import { readRecentRooms, type RecentRoom } from "../recentRooms";
import { DEFAULT_CHARACTER } from "../characterMeta";
import { MAX_SHOWCASE } from "../net/protocol";
import { cleanReminders, type Reminder } from "../reminders";
import { roomStatus } from "../roomStatus";
import { isTauri, windowLabel } from "../composables/tauri";
import { STANDALONE } from "../edition";
import { cleanGuide, mergeGuide, type Guide } from "../guide";
import { cleanTheme, type UiTheme } from "../uiTheme";
import { LIVE_REMIND_LEADS, type LiveRemindLead, type LiveStarItem } from "../calendar/types";
import type { ScheduleZone } from "../calendar/time";

export interface Settings {
  serverUrl: string;
  nick: string;
  character: string;
  /** Pet scale factor relative to the 240x135 base canvas. */
  scale: number;
  /** How much of the pets' figures shows on the desk, 0.3 to 1; bubbles, names and the strip stay solid. */
  petOpacity: number;
  mouseFollow: boolean;
  mouseSensitivity: number;
  clickThrough: boolean;
  alwaysOnTop: boolean;
  /** Whether the app appears in the macOS Dock. */
  showDockIcon: boolean;
  /** Whether the app shows an icon in the macOS menu bar. */
  showTrayIcon: boolean;
  lastRoom: string;
  /** The room the save was in when the app last closed ("" = none), left neither on purpose nor by being turned
   * away: with autoRejoin the desk goes back into it once on start. */
  rejoinRoom: string;
  /** The online page's switch: go back into rejoinRoom on start, also when nobody is in it (that makes it again). */
  autoRejoin: boolean;
  /** The rooms joined lately, newest first (recentRooms.ts). */
  recentRooms: RecentRoom[];
  /** Tap batching window (100–200ms). */
  batchMs: number;
  /** Quick emotes mirrored to the server. */
  favorites: string[];
  /** How long an emote bubble stays (ms). */
  emoteHoldMs: number;
  /** Size of other members' pets relative to the base canvas. */
  remoteScale: number;
  showNames: boolean;
  /** Partners' name plates; off shows their plain name tags. */
  showPlates: boolean;
  /** Shows partners by their pet's member name instead of their nickname, for streaming. */
  hideNicks: boolean;
  /** Name plate worn on partners' desks: a big hidden card id or a manifest `plates` id ("" = none). */
  plate: string;
  /** Card ids and photocard item ids pinned to the profile room members open (src/showcase.ts), at most MAX_SHOWCASE, in order. */
  showcase: string[];
  /** Ranked on the collection board (the 排行 page); off keeps the save off it. */
  onBoard: boolean;
  /** Turns down every rock-paper-scissors invite; the room server answers them for this client. */
  duelDnd: boolean;
  /** The status shown to rooms: a `ROOM_STATUSES` id, "" for none. */
  status: string;
  /**
   * Own pet and panel position on the desktop overlay (CSS px, -1 = default place). The own pet's petY says it: its petX
   * may be below 0, its box standing out past the left edge.
   */
  petX: number;
  petY: number;
  panelX: number;
  panelY: number;
  /** Counter bar shows today's or all-time taps. */
  tapView: "today" | "total";
  /** Dynamic cards play their own sound in the reveal and the card preview. */
  cardAudio: boolean;
  /** Synthesized interface sounds: page turns, card flips, the alpaca. */
  sfx: boolean;
  /** Loudness of card audio and interface sounds, 0 to 1. */
  volume: number;
  /** "+N" shards over the own pet while typing. */
  shardPop: boolean;
  /** The own pet's reminders as a whole (src/nudge.ts): off, none of the ones below comes up. */
  healthTips: boolean;
  /** The reminders that come after some time at the computer: the built-in ones and the player's own (src/reminders.ts). */
  reminders: Reminder[];
  /** The once-a-day ones: the hello, the lunch question and the bedtime line. */
  tipGreet: boolean;
  tipLunch: boolean;
  tipNight: boolean;
  /** Tomato timer lengths in minutes: the focus (5–120) and the rest (1–60). */
  pomodoroFocus: number;
  pomodoroRest: number;
  /** A longer rest every few rounds (src/pomodoro.ts). */
  pomodoroLong: boolean;
  /** The next focus starts by itself after the rest; off, the pet asks first. */
  pomodoroAuto: boolean;
  /** A short tune when a focus or a rest ends. */
  pomodoroSound: boolean;
  /** A notice from the system too when a focus or a rest ends, seen while the pet is hidden or a game fills the screen. */
  pomodoroNotify: boolean;
  /** The tomato timer's tune when a todo comes due (stores/todo.ts). */
  todoSound: boolean;
  /** A notice from the system too when a todo comes due. */
  todoNotify: boolean;
  /** The pet says so when a dumpling race starts, with a key to watch it (pet/RaceBubble.vue). */
  raceRemind: boolean;
  /** Live broadcast calendar reminders over the own pet (pet/LiveBubble.vue). */
  liveRemind: boolean;
  /** Lead time in minutes before a stream starts (0, 5, 15 or 30). */
  liveRemindMin: LiveRemindLead;
  /** A short tune when a followed or starred live stream comes due. */
  liveSound: boolean;
  /** A system notification when a followed or starred live stream comes due. */
  liveNotify: boolean;
  /** Followed calendar member ids (e.g. "diana", "asoul") whose streams automatically alert. */
  liveFollowMembers: string[];
  /** Individually starred calendar events, pruned once past endAt. */
  liveStarred: LiveStarItem[];
  scheduleZone: ScheduleZone;
  scheduleLiveBadge: boolean;
  /** The todos' window stays over other windows. */
  todoPinned: boolean;
  /** Where the todos' window was left: its top left corner in screen pixels; both -1 before it was first moved. */
  todoX: number;
  todoY: number;
  /** The todos' window's size in logical pixels, set by the grip at its corner (TODO_MIN to TODO_MAX). */
  todoW: number;
  todoH: number;
  /** The radio's current lyric line in a bubble over the own pet (pet/FmLyricBubble.vue). */
  fmPetLyrics: boolean;
  /** The radio's lyrics in their own window over the desktop (LyricsApp.vue). */
  fmDeskLyrics: boolean;
  /** The mouse goes through the lyrics window. */
  fmDeskLyricsLocked: boolean;
  /** The lyrics window's text size, an index into FM_DESK_LYRICS_SIZES. */
  fmDeskLyricsSize: number;
  /** Where the lyrics window was left: its top left corner in screen pixels; both -1 before it was first moved. */
  fmDeskLyricsX: number;
  fmDeskLyricsY: number;
  /** Partners' pets on the desk; off leaves only the own pet. */
  showPartners: boolean;
  /**
   * How partners stand: each where it was dragged ("free"), side by side on the bottom edge ("row"), or together in
   * rows that move as one ("formation").
   */
  partnerLayout: PartnerLayout;
  /** Pets per row of the formation (1–10). */
  formationCols: number;
  /** Top-left of the formation (CSS px, -1 = next to the own pet). */
  formationX: number;
  formationY: number;
  /** The formation's last row stands on the bottom edge of the screen. */
  formationDocked: boolean;
  /** Left of the row of partners on the bottom edge (CSS px, -1 = next to the own pet); below -1 a row wider than the
   * screen starts left of it. */
  partnerRowX: number;
  /** The strip under the own pet is folded away; a click on the pet shows it for a few seconds. */
  barFolded: boolean;
  /** The strip shrinks with a small own pet; off, it keeps the size of `barScale` whatever the pet's. */
  barFollow: boolean;
  /** Scale of the strip while `barFollow` is off. */
  barScale: number;
  /**
   * Size of the panel window as the settings page shows it (PANEL_SIZES): its page keeps the layout of 1000×720 CSS
   * px and is drawn PANEL_BASE times this as large (src-tauri/src/panel_place.rs, `fit`). Up to 1.3.0 it was
   * `panelScale`, the drawn size itself, 1 by default.
   */
  panelSize: number;
  /**
   * The panel's proportions unlocked from the lock by 面板大小: its window is stretched by its edges and its page laid
   * out at panelPageW×panelPageH CSS px, drawn panelSize as large (src-tauri/src/lib.rs `set_panel_page`). Locked, the
   * page is 1000×720.
   */
  panelFree: boolean;
  panelPageW: number;
  panelPageH: number;
  /** The own name plate stands where the strip would (swapped from the strip's menu). */
  barPlate: boolean;
  /** The own pet stands on the bottom edge of the screen: its desk on the edge, the strip hidden. */
  petDocked: boolean;
  /** Global shortcut that hides the pet and the panel and brings them back ("" = none), e.g. "Control+Alt+KeyH". */
  bossKey: string;
  /** Whether hiding with bossKey also pauses the radio. */
  hidePausesRadio: boolean;
  /** Global shortcut that flips click-through ("" = none), in the same form as bossKey. */
  clickThroughKey: string;
  /** Global shortcut that moves the pet to the next monitor as the tray does ("" = none), in the same form as bossKey. */
  monitorKey: string;
  /** Modifiers of the emote keys ("" = none), e.g. "Control+Alt": with 1 to 8 they play the quick emote at that place. */
  emoteKey: string;
  /** The capture window is open: a regular window with the own pet on a flat colour, for OBS and screenshots. */
  captureOpen: boolean;
  /** Background of the capture window, "#rrggbb"; keyed out in the recording software. */
  captureBg: string;
  /** Size of the capture window, CSS px: the size it was last dragged to. */
  captureW: number;
  captureH: number;
  /** Version of the user agreement and privacy policy last agreed to ("" = never); see src/legal. */
  termsAgreed: string;
  /** App version whose free-of-charge statement was last confirmed ("" = never); asked again by every new version. */
  statementSeen: string;
  /**
   * The standalone edition's own: app version whose standalone statement was last confirmed ("" = never). Kept apart
   * from statementSeen, so the two editions never confirm for each other.
   */
  standaloneStatementSeen: string;
  /** The mystery key in About has been opened; until then its sparkle twinkles now and then. */
  promoSeen: boolean;
  /** What the feedback dialog holds unsent: the text and the contact, kept until a send goes through. */
  feedbackText: string;
  feedbackContact: string;
  /** Names the player gave their own skins, by skin id (stores/skinNotes.ts). */
  skinNotes: Record<string, string>;
  /** Two-form skins held in one form, by skin id: true the second, false the first; the others change with typing
   *  (stores/skinForms.ts). */
  skinForms: Record<string, boolean>;
  /** Member keys (`memberKey`) of room partners whose desk pet is hidden locally while `showPartners` stays on. */
  hiddenPartners: string[];
  /** Character and skin names in the startup random pool; when non-empty, one owned entry is picked on start. */
  randomSkins: string[];
  /** Skins whose series' film has been seen over the panel (panel/BannerStage.vue): the first time it plays a while
   *  before it may be cut short, later it may be cut short at once. */
  openingsSeen: string[];
  /** A series' stage video plays silent, and its pool opens on the stage without the film (panel/BannerStage.vue). */
  stageMuted: boolean;
  /** China-time days ("YYYY-MM-DD") the first month's confetti went off on this device (src/firstMonth.ts). */
  firstMonthDays: string[];
  /** The first month's gift was claimed (or the server said it already was): its key no longer shows. */
  firstMonthClaimed: boolean;
  /** The first-run guide's progress (src/guide.ts); replaced as a whole, never changed in place. */
  guide: Guide;
  /** A photocard looked at (panel/photo/PhotoViewer.vue) has a light that follows the pointer and leans after it; off,
   *  it has no highlight and is only turned by hand. */
  photoLamp: boolean;
  /** The look of every window (src/uiTheme.ts); "dark" is open to everyone, "aulos" is drawn only once the three Aulos
   *  skins are owned, "circus" only once the three 好戏开场 skins are. */
  theme: UiTheme;
}

const KEY = "asoultappo.settings.v1";

/** The partner layouts in the order the online page lists them. */
export const PARTNER_LAYOUTS = ["free", "row", "formation"] as const;
export type PartnerLayout = (typeof PARTNER_LAYOUTS)[number];
/** How partners are named: their nickname, their pet's member name (for streaming), or no name tag on the desk. */
export type PartnerNames = "nick" | "member" | "off";
export const partnerNames = (s: Pick<Settings, "showNames" | "hideNicks">): PartnerNames =>
  !s.showNames ? "off" : s.hideNicks ? "member" : "nick";
export function setPartnerNames(s: Pick<Settings, "showNames" | "hideNicks">, v: PartnerNames) {
  s.showNames = v !== "off";
  s.hideNicks = v === "member";
}
/** Longest skin note, in characters. */
export const SKIN_NOTE_MAX = 10;
export const RANDOM_SKINS_MAX = 64;
const LEGACY_SERVER_URL = "http://121.36.224.230:8000";

/** The lyrics window's text sizes in CSS pixels: small, medium, large, extra large. */
export const FM_DESK_LYRICS_SIZES = [24, 30, 36, 42] as const;

/** The todos' window's size limits: below the minimum the time picker no longer fits. */
export const TODO_MIN = { w: 280, h: 340 } as const;
export const TODO_MAX = { w: 800, h: 1200 } as const;
export const todoSize = (v: number, side: "w" | "h") =>
  Math.round(Math.min(TODO_MAX[side], Math.max(TODO_MIN[side], Number.isFinite(v) ? v : TODO_MIN[side])));

export const DEFAULT_SETTINGS: Settings = {
  // The standalone edition has no server (src/edition.ts).
  serverUrl: STANDALONE ? "" : "https://len5010.top/tappo",
  nick: "",
  character: DEFAULT_CHARACTER,
  scale: 1,
  petOpacity: 1,
  mouseFollow: true,
  mouseSensitivity: 0.3,
  clickThrough: false,
  alwaysOnTop: true,
  showDockIcon: true,
  showTrayIcon: true,
  lastRoom: "",
  rejoinRoom: "",
  autoRejoin: false,
  recentRooms: [],
  batchMs: 150,
  favorites: [],
  emoteHoldMs: 2500,
  remoteScale: 1,
  showNames: true,
  showPlates: true,
  hideNicks: false,
  plate: "",
  showcase: [],
  onBoard: true,
  duelDnd: false,
  status: "",
  petX: -1,
  petY: -1,
  panelX: -1,
  panelY: -1,
  tapView: "today",
  cardAudio: true,
  sfx: true,
  volume: 1,
  shardPop: true,
  healthTips: true,
  reminders: cleanReminders(undefined),
  tipGreet: true,
  tipLunch: true,
  tipNight: true,
  pomodoroFocus: 25,
  pomodoroRest: 5,
  pomodoroLong: true,
  pomodoroAuto: false,
  pomodoroSound: true,
  pomodoroNotify: false,
  todoSound: true,
  todoNotify: false,
  raceRemind: false,
  liveRemind: true,
  liveRemindMin: 5,
  liveSound: true,
  liveNotify: false,
  liveFollowMembers: [],
  liveStarred: [],
  scheduleZone: "local",
  scheduleLiveBadge: true,
  todoPinned: true,
  todoX: -1,
  todoY: -1,
  todoW: 320,
  todoH: 460,
  fmPetLyrics: true,
  fmDeskLyrics: false,
  fmDeskLyricsLocked: false,
  fmDeskLyricsSize: 1,
  fmDeskLyricsX: -1,
  fmDeskLyricsY: -1,
  showPartners: true,
  partnerLayout: "free",
  formationCols: 5,
  formationX: -1,
  formationY: -1,
  formationDocked: false,
  partnerRowX: -1,
  barFolded: false,
  barFollow: true,
  barScale: 1,
  panelSize: 1,
  panelFree: false,
  panelPageW: 1000,
  panelPageH: 720,
  barPlate: false,
  petDocked: false,
  bossKey: "",
  hidePausesRadio: false,
  clickThroughKey: "",
  monitorKey: "",
  emoteKey: "",
  captureOpen: false,
  captureBg: "#00ff00",
  captureW: 560,
  captureH: 412,
  termsAgreed: "",
  statementSeen: "",
  standaloneStatementSeen: "",
  promoSeen: false,
  feedbackText: "",
  feedbackContact: "",
  skinNotes: {},
  skinForms: {},
  hiddenPartners: [],
  randomSkins: [],
  openingsSeen: [],
  stageMuted: false,
  firstMonthDays: [],
  firstMonthClaimed: false,
  guide: cleanGuide(undefined),
  photoLamp: true,
  theme: "default",
};

/** A note as it is kept: trimmed and at most SKIN_NOTE_MAX characters. */
export const cleanSkinNote = (text: string) => [...text.trim()].slice(0, SKIN_NOTE_MAX).join("");

function cleanSkinNotes(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, text] of Object.entries(raw).slice(0, 64)) {
    const note = typeof text === "string" ? cleanSkinNote(text) : "";
    if (note && name.length <= 32) out[name] = note;
  }
  return out;
}

function cleanSkinForms(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, form] of Object.entries(raw).slice(0, 64)) {
    if (typeof form === "boolean" && name.length <= 32) out[name] = form;
  }
  return out;
}

function cleanStringList(raw: unknown, maxCount: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const v = item.trim();
    if (!v || v.length > maxLen || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
    if (out.length >= maxCount) break;
  }
  return out;
}

function cleanLiveFollowMembers(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || id.length > 24 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 16) break;
  }
  return out;
}

function cleanLiveStarred(raw: unknown): LiveStarItem[] {
  if (!Array.isArray(raw)) return [];
  const map = new Map<string, number>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { id, endAt } = item as { id?: unknown; endAt?: unknown };
    if (typeof id !== "string" || !id.trim() || id.length > 128) continue;
    if (typeof endAt !== "number" || !Number.isFinite(endAt) || endAt <= 0) continue;
    map.set(id.trim(), Math.round(endAt));
  }
  return [...map.entries()].slice(-100).map(([id, endAt]) => ({ id, endAt }));
}

function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | undefined {
  try {
    const s = globalThis.localStorage;
    return s && typeof s.getItem === "function" && typeof s.setItem === "function" ? s : undefined;
  } catch {
    return undefined;
  }
}

/** The panel's size 1 on the settings page draws its page this many times as large. */
export const PANEL_BASE = 1.1;
/** The sizes the settings page offers (`panelSize`), in steps of 0.1. */
export const PANEL_SIZES = [0.8, 1.4] as const;
/** The page sizes a stretched panel can have, in CSS px (`panel_place::FREE_MIN`, `FREE_MAX`). */
export const PANEL_PAGE_MIN = [800, 540] as const;
export const PANEL_PAGE_MAX = [3200, 2000] as const;
/** A stretched page held to PANEL_PAGE_MIN and PANEL_PAGE_MAX, in whole CSS px. */
export function panelPage(w: number, h: number): [number, number] {
  const hold = (v: number, i: 0 | 1, fallback: number) =>
    Number.isFinite(v) ? Math.round(Math.min(PANEL_PAGE_MAX[i], Math.max(PANEL_PAGE_MIN[i], v))) : fallback;
  return [hold(w, 0, 1000), hold(h, 1, 720)];
}

export function loadSettings(storage: Pick<Storage, "getItem"> | undefined = defaultStorage()): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  try {
    const raw = storage?.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Settings>;
      for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
        if (typeof parsed[k] === typeof DEFAULT_SETTINGS[k] && parsed[k] !== undefined) {
          (out as unknown as Record<string, unknown>)[k] = parsed[k];
        }
      }
      // Up to 1.2: the plate came up only with the handle's plate setting on; with it off a plate left up stays down.
      if ("gripPlate" in parsed && (parsed as { gripPlate?: unknown }).gripPlate !== true) out.barPlate = false;
      // Up to 1.3.0 the drawn size was kept, 1 by default. The default now draws at PANEL_BASE: a size left at 1 takes
      // it, another keeps about the size it drew.
      const drawn = (parsed as { panelScale?: unknown }).panelScale;
      if (!("panelSize" in parsed) && typeof drawn === "number" && drawn !== 1) {
        out.panelSize = Math.round((drawn / PANEL_BASE) * 10) / 10;
      }
    }
  } catch {
    /* corrupted -> defaults */
  }
  // The server moved behind len5010.top; devices still on the old address follow it.
  if (STANDALONE) out.serverUrl = "";
  else if (out.serverUrl === LEGACY_SERVER_URL) out.serverUrl = DEFAULT_SETTINGS.serverUrl;
  out.batchMs = Math.min(200, Math.max(100, out.batchMs));
  out.scale = Math.min(3, Math.max(0.5, out.scale));
  out.petOpacity = Math.min(1, Math.max(0.3, out.petOpacity));
  out.remoteScale = Math.min(1.5, Math.max(0.4, out.remoteScale));
  out.barScale = Math.min(1.5, Math.max(0.6, out.barScale));
  out.panelSize = Math.min(PANEL_SIZES[1], Math.max(PANEL_SIZES[0], out.panelSize));
  [out.panelPageW, out.panelPageH] = panelPage(out.panelPageW, out.panelPageH);
  out.emoteHoldMs = Math.min(6000, Math.max(1200, out.emoteHoldMs));
  out.volume = Math.min(1, Math.max(0, out.volume));
  out.pomodoroFocus = Math.min(120, Math.max(5, Math.round(out.pomodoroFocus)));
  out.pomodoroRest = Math.min(60, Math.max(1, Math.round(out.pomodoroRest)));
  out.recentRooms = readRecentRooms(out.recentRooms);
  out.favorites = Array.isArray(out.favorites)
    ? out.favorites.filter((k): k is string => typeof k === "string").slice(0, 8)
    : [];
  out.showcase = Array.isArray(out.showcase)
    ? [...new Set(out.showcase.filter((k): k is string => typeof k === "string"))].slice(0, MAX_SHOWCASE)
    : [];
  if (out.tapView !== "today" && out.tapView !== "total") out.tapView = "today";
  if (!PARTNER_LAYOUTS.includes(out.partnerLayout)) out.partnerLayout = "free";
  // Up to 1.2.5 both switches could be on with the nicknames switch out of sight; no names wins.
  if (!out.showNames) out.hideNicks = false;
  out.formationCols = Math.min(10, Math.max(1, Math.round(out.formationCols)));
  out.formationX = Math.max(-1, Math.round(out.formationX));
  out.formationY = Math.max(-1, Math.round(out.formationY));
  out.partnerRowX = Math.round(out.partnerRowX);
  // Screen pixels may be negative left of or above the main monitor.
  out.todoX = Math.round(out.todoX);
  out.todoY = Math.round(out.todoY);
  out.todoW = todoSize(out.todoW, "w");
  out.fmDeskLyricsX = Math.round(out.fmDeskLyricsX);
  out.fmDeskLyricsY = Math.round(out.fmDeskLyricsY);
  out.fmDeskLyricsSize = Math.min(FM_DESK_LYRICS_SIZES.length - 1, Math.max(0, Math.round(out.fmDeskLyricsSize)));
  out.todoH = todoSize(out.todoH, "h");
  if (!roomStatus(out.status)) out.status = "";
  if (!/^#[0-9a-f]{6}$/i.test(out.captureBg)) out.captureBg = DEFAULT_SETTINGS.captureBg;
  out.captureW = Math.min(1600, Math.max(160, Math.round(out.captureW)));
  out.captureH = Math.min(1600, Math.max(160, Math.round(out.captureH)));
  out.skinNotes = cleanSkinNotes(out.skinNotes);
  out.skinForms = cleanSkinForms(out.skinForms);
  out.hiddenPartners = cleanStringList(out.hiddenPartners, Infinity, 64);
  out.randomSkins = cleanStringList(out.randomSkins, RANDOM_SKINS_MAX, 32);
  out.openingsSeen = cleanStringList(out.openingsSeen, 32, 32);
  out.firstMonthDays = cleanStringList(out.firstMonthDays, 8, 10);
  if (!(LIVE_REMIND_LEADS as readonly number[]).includes(out.liveRemindMin)) out.liveRemindMin = 5;
  out.liveFollowMembers = cleanLiveFollowMembers(out.liveFollowMembers);
  out.liveStarred = cleanLiveStarred(out.liveStarred);
  if (out.scheduleZone !== "beijing" && out.scheduleZone !== "local") out.scheduleZone = DEFAULT_SETTINGS.scheduleZone;
  // As long as the server takes them (stores/feedback.ts).
  out.feedbackText = out.feedbackText.slice(0, 1000);
  out.feedbackContact = out.feedbackContact.slice(0, 100);
  out.reminders = cleanReminders(out.reminders);
  // Missing up to 1.2.5: the guide then starts.
  out.guide = cleanGuide(out.guide);
  out.theme = cleanTheme(out.theme);
  return out;
}

export const settings = reactive<Settings>(loadSettings());

export const isPartnerHidden = (key: string, list: readonly string[] = settings.hiddenPartners): boolean =>
  list.includes(key);

/** Toggles whether partner [key] (`memberKey`) is hidden on the desk; returns the new hidden state. */
export function togglePartnerHidden(key: string): boolean {
  const clean = key.trim();
  if (!clean || clean.length > 64) return false;
  if (settings.hiddenPartners.includes(clean)) {
    settings.hiddenPartners = settings.hiddenPartners.filter((k) => k !== clean);
    return false;
  }
  settings.hiddenPartners = [...settings.hiddenPartners, clean];
  return true;
}

export const isRandomSkin = (name: string, list: readonly string[] = settings.randomSkins): boolean =>
  list.includes(name);

/** Toggles whether character or skin [name] is in the startup random pool; returns the new membership state. */
export function toggleRandomSkin(name: string): boolean {
  const clean = name.trim();
  if (!clean || clean.length > 32) return false;
  if (settings.randomSkins.includes(clean)) {
    settings.randomSkins = settings.randomSkins.filter((n) => n !== clean);
    return false;
  }
  const next = [...settings.randomSkins, clean];
  settings.randomSkins = next.slice(Math.max(0, next.length - RANDOM_SKINS_MAX));
  return true;
}

/** Picks one owned character or skin uniformly from [pool]; null when none in [pool] is owned. */
export function pickRandomSkin(
  pool: readonly string[],
  owns: (name: string) => boolean,
  rand: () => number = Math.random,
): string | null {
  const eligible = [...new Set(pool.map((n) => n.trim()).filter((n) => n && owns(n)))];
  if (!eligible.length) return null;
  const idx = Math.min(eligible.length - 1, Math.max(0, Math.floor(rand() * eligible.length)));
  return eligible[idx]!;
}

const SAVE_DEBOUNCE_MS = 200;
// In Tauri only the desk window writes settings to localStorage; side windows sync edits through it (desktop/settingsSync.ts).
const canPersist = !isTauri || windowLabel === "main";
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saveDirty = false;

/** Writes the settings waiting for the debounce now: before the app restarts, which runs no page-leave handler. */
export function flushSettings(): void {
  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  const storage = defaultStorage();
  if (!saveDirty || !canPersist || !storage) {
    saveDirty = false;
    return;
  }
  saveDirty = false;
  try {
    storage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable */
  }
}

if (canPersist) {
  watch(
    settings,
    () => {
      if (!defaultStorage()) return;
      saveDirty = true;
      if (saveTimer !== undefined) clearTimeout(saveTimer);
      saveTimer = setTimeout(flushSettings, SAVE_DEBOUNCE_MS);
    },
    { deep: true, flush: "sync" },
  );
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    globalThis.document?.addEventListener("visibilitychange", () => {
      if (document.hidden) flushSettings();
    });
    window.addEventListener("pagehide", flushSettings);
    window.addEventListener("beforeunload", flushSettings);
  }
}

// The browser preview opens the todos' window as a popup of the same origin: each page follows the settings the
// other one writes. The app's windows pass theirs through the desk instead (desktop/settingsSync.ts).
if (!isTauri && typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    const loaded = loadSettings();
    Object.assign(settings, { ...loaded, guide: mergeGuide(settings.guide, loaded.guide) });
  });
}
