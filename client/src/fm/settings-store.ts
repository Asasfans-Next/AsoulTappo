import { reactive } from "vue";

export const SETTINGS_STORAGE_KEY = "asoultappo.fm.settings.v1";

export type SourcePreference = "lyrics" | "studio" | "live";
export type QueueEndBehavior = "loop" | "stop";
export type LyricsSize = "s" | "m" | "l" | "xl";
export type LyricsAlign = "center" | "left";
export type RowDensity = "compact" | "comfortable";
export type RowClickMode = "single" | "double";
export type FloatingSize = "s" | "m" | "l" | "xl";

export interface FloatingPosition {
  x: number;
  y: number;
}

export interface AppSettings {
  sourcePreference: SourcePreference;
  queueEnd: QueueEndBehavior;
  lyricsSize: LyricsSize;
  lyricsAlign: LyricsAlign;
  showStaticLyrics: boolean;
  rowDensity: RowDensity;
  rowClick: RowClickMode;
  floatingEnabled: boolean;
  floatingShowNext: boolean;
  floatingLocked: boolean;
  floatingSize: FloatingSize;
  floatingOpacity: number;
  floatingPosition: FloatingPosition | null;
}

export const DEFAULT_SETTINGS: AppSettings = {
  sourcePreference: "lyrics",
  queueEnd: "loop",
  lyricsSize: "m",
  lyricsAlign: "left",
  showStaticLyrics: true,
  rowDensity: "compact",
  rowClick: "single",
  floatingEnabled: true,
  floatingShowNext: true,
  floatingLocked: false,
  floatingSize: "m",
  floatingOpacity: 0.72,
  floatingPosition: null,
};

export const LYRICS_SIZES: readonly LyricsSize[] = ["s", "m", "l", "xl"];
export const FLOATING_SIZES: readonly FloatingSize[] = ["s", "m", "l", "xl"];

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function parsePosition(value: unknown): FloatingPosition | null {
  if (!value || typeof value !== "object") return null;
  const { x, y } = value as { x?: unknown; y?: unknown };
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: clamp01(x), y: clamp01(y) };
}

export function parseSettings(raw: unknown): AppSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_SETTINGS };
  const value = raw as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const opacity = value.floatingOpacity;
  return {
    sourcePreference: pick(value.sourcePreference, ["lyrics", "studio", "live"], d.sourcePreference),
    queueEnd: pick(value.queueEnd, ["loop", "stop"], d.queueEnd),
    lyricsSize: pick(value.lyricsSize, LYRICS_SIZES, d.lyricsSize),
    lyricsAlign: pick(value.lyricsAlign, ["center", "left"], d.lyricsAlign),
    showStaticLyrics: bool(value.showStaticLyrics, d.showStaticLyrics),
    rowDensity: pick(value.rowDensity, ["compact", "comfortable"], d.rowDensity),
    rowClick: pick(value.rowClick, ["single", "double"], d.rowClick),
    floatingEnabled: bool(value.floatingEnabled, d.floatingEnabled),
    floatingShowNext: bool(value.floatingShowNext, d.floatingShowNext),
    floatingLocked: bool(value.floatingLocked, d.floatingLocked),
    floatingSize: pick(value.floatingSize, FLOATING_SIZES, d.floatingSize),
    floatingOpacity:
      typeof opacity === "number" && Number.isFinite(opacity) ? Math.max(0.2, Math.min(1, opacity)) : d.floatingOpacity,
    floatingPosition: parsePosition(value.floatingPosition),
  };
}

function loadSettings(): AppSettings {
  if (typeof window === "undefined") return { ...DEFAULT_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    return raw ? parseSettings(JSON.parse(raw)) : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export const settings = reactive<AppSettings>(loadSettings());

function saveSettings(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Keep the in-memory settings if storage is full.
  }
}

export function updateSettings(patch: Partial<AppSettings>): void {
  Object.assign(settings, patch);
  saveSettings();
}

export function resetSettings(): void {
  updateSettings({ ...DEFAULT_SETTINGS });
}

export function startFmSettingsSync(): () => void {
  if (typeof window === "undefined") return () => {};
  const sync = (event: StorageEvent) => {
    if (event.key !== SETTINGS_STORAGE_KEY) return;
    try {
      Object.assign(settings, parseSettings(event.newValue ? JSON.parse(event.newValue) : null));
    } catch {
      Object.assign(settings, DEFAULT_SETTINGS);
    }
  };
  window.addEventListener("storage", sync);
  return () => window.removeEventListener("storage", sync);
}
