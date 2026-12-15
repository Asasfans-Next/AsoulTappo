import { afterEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import { AULOS_THEME_SKINS, aulosThemeUnlocked, CIRCUS_THEME_SKINS, cleanTheme, paintTheme, shownTheme, type ThemeRoot, type ThemeUnlocks } from "./uiTheme";
import { DEFAULT_SETTINGS, loadSettings, settings } from "./stores/settings";
import { collection, status } from "./stores/player";
import { setThemeUnlocks, startUiTheme, themeUnlocks } from "./stores/uiTheme";
import { ownedThemes, ownsAulosTheme, trackThemeUnlock } from "./stores/uiThemeUnlock";
import type { PlayerStatus } from "./net/api";
import { manifest } from "./manifest";

const store = (v: unknown) => ({ getItem: () => JSON.stringify(v) });

/** A root element as far as the look goes: its attributes. */
function fakeRoot(): ThemeRoot & { attrs: Map<string, string> } {
  const attrs = new Map<string, string>();
  return { attrs, setAttribute: (n, v) => void attrs.set(n, v), removeAttribute: (n) => void attrs.delete(n) };
}

const ownedAll = Object.fromEntries(AULOS_THEME_SKINS.map((n) => [`char:${n}`, 1]));
const ownedCircus = Object.fromEntries(CIRCUS_THEME_SKINS.map((n) => [`char:${n}`, 1]));
const unlocks = (aulos: boolean, circus = false): ThemeUnlocks => ({ aulos, circus });

describe("theme setting", () => {
  it("defaults to the default look and keeps a dark or an Aulos pick", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("default");
    expect(loadSettings(store({})).theme).toBe("default");
    expect(loadSettings(store({ theme: "aulos" })).theme).toBe("aulos");
    expect(loadSettings(store({ theme: "dark" })).theme).toBe("dark");
    expect(loadSettings(store({ theme: "circus" })).theme).toBe("circus");
    for (const theme of ["default", "dark", "aulos", "circus"]) expect(cleanTheme(theme)).toBe(theme);
  });
  it("takes anything else for the default", () => {
    for (const theme of ["DARK", "AULOS", "night", "", 1, null, ["aulos"], { theme: "dark" }]) {
      expect(loadSettings(store({ theme })).theme).toBe("default");
    }
    expect(cleanTheme(undefined)).toBe("default");
  });
});

describe("Aulos unlock", () => {
  it("names skins the manifest has", () => {
    for (const name of AULOS_THEME_SKINS) expect(manifest.skins.some((s) => s.name === name)).toBe(true);
  });
  it("needs all three Aulos skins", () => {
    expect(ownsAulosTheme(ownedAll, false)).toBe(true);
    expect(ownsAulosTheme({}, false)).toBe(false);
    for (const name of AULOS_THEME_SKINS) {
      const owned = { ...ownedAll, [`char:${name}`]: 0 };
      expect(ownsAulosTheme(owned, false)).toBe(false);
    }
  });
  it("is unlocked in the standalone edition whatever is owned", () => {
    expect(ownsAulosTheme({}, true)).toBe(true);
    expect(aulosThemeUnlocked(() => false, true)).toBe(true);
  });
  it("draws the default for an Aulos pick that is not unlocked", () => {
    expect(shownTheme("aulos", unlocks(true))).toBe("aulos");
    expect(shownTheme("aulos", unlocks(false))).toBe("default");
    expect(shownTheme("aulos", unlocks(false, true))).toBe("default");
    expect(shownTheme("default", unlocks(true))).toBe("default");
    expect(shownTheme("default", unlocks(false))).toBe("default");
  });
  it("draws the dark look whatever the unlock", () => {
    expect(shownTheme("dark", unlocks(false))).toBe("dark");
    expect(shownTheme("dark", unlocks(true, true))).toBe("dark");
  });
});

describe("circus unlock", () => {
  it("names skins the manifest has", () => {
    for (const name of CIRCUS_THEME_SKINS) expect(manifest.skins.some((s) => s.name === name)).toBe(true);
  });
  it("needs all three 好戏开场 skins, apart from the Aulos ones", () => {
    expect(ownedThemes(ownedCircus, false)).toEqual({ aulos: false, circus: true });
    expect(ownedThemes(ownedAll, false)).toEqual({ aulos: true, circus: false });
    expect(ownedThemes({ ...ownedAll, ...ownedCircus }, false)).toEqual({ aulos: true, circus: true });
    for (const name of CIRCUS_THEME_SKINS) expect(ownedThemes({ ...ownedCircus, [`char:${name}`]: 0 }, false).circus).toBe(false);
    expect(ownedThemes({}, true)).toEqual({ aulos: true, circus: true });
  });
  it("draws a circus pick only while it is unlocked", () => {
    expect(shownTheme("circus", unlocks(false, true))).toBe("circus");
    expect(shownTheme("circus", unlocks(true, false))).toBe("default");
  });
});

describe("root attribute", () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
    settings.theme = "default";
    status.value = null;
    collection.owned = {};
    setThemeUnlocks(unlocks(false));
  });

  it("writes the night palette for the dark and the Aulos look, and the brand for the Aulos look only", () => {
    const root = fakeRoot();
    paintTheme(root, "aulos");
    expect(root.attrs.get("data-theme")).toBe("aulos");
    expect(root.attrs.get("data-brand")).toBe("aulos");
    paintTheme(root, "dark");
    expect(root.attrs.get("data-theme")).toBe("aulos");
    expect(root.attrs.has("data-brand")).toBe(false);
    paintTheme(root, "aulos");
    paintTheme(root, "default");
    expect(root.attrs.has("data-theme")).toBe(false);
    expect(root.attrs.has("data-brand")).toBe(false);
    paintTheme(root, "dark");
    expect([...root.attrs]).toEqual([["data-theme", "aulos"]]);
    paintTheme(root, "circus");
    expect(root.attrs.get("data-theme")).toBe("circus");
    expect(root.attrs.get("data-brand")).toBe("circus");
    paintTheme(root, "default");
    expect(root.attrs.size).toBe(0);
  });

  it("draws a dark pick at once, locked or not", async () => {
    const root = fakeRoot();
    stops.push(startUiTheme(root));
    settings.theme = "dark";
    await nextTick();
    expect(themeUnlocks.value.aulos).toBe(false);
    expect(root.attrs.get("data-theme")).toBe("aulos");
    expect(root.attrs.has("data-brand")).toBe(false);
    setThemeUnlocks(unlocks(true));
    await nextTick();
    expect(root.attrs.get("data-theme")).toBe("aulos");
    expect(root.attrs.has("data-brand")).toBe(false);
    settings.theme = "aulos";
    await nextTick();
    expect(root.attrs.get("data-brand")).toBe("aulos");
    settings.theme = "dark";
    await nextTick();
    expect(root.attrs.get("data-theme")).toBe("aulos");
    expect(root.attrs.has("data-brand")).toBe(false);
  });

  it("follows the setting and the unlock as they change, without changing the setting", async () => {
    const root = fakeRoot();
    stops.push(startUiTheme(root));
    expect(root.attrs.has("data-theme")).toBe(false);
    settings.theme = "aulos";
    await nextTick();
    // Picked but not unlocked: the default is drawn and the pick stays.
    expect(root.attrs.has("data-theme")).toBe(false);
    expect(root.attrs.has("data-brand")).toBe(false);
    expect(settings.theme).toBe("aulos");
    setThemeUnlocks(unlocks(true));
    await nextTick();
    expect(root.attrs.get("data-theme")).toBe("aulos");
    expect(root.attrs.get("data-brand")).toBe("aulos");
    settings.theme = "default";
    await nextTick();
    expect(root.attrs.has("data-theme")).toBe(false);
    expect(root.attrs.has("data-brand")).toBe(false);
  });

  it("works the unlock out from the collection once the save's status is in", async () => {
    const root = fakeRoot();
    stops.push(startUiTheme(root), trackThemeUnlock());
    settings.theme = "aulos";
    setThemeUnlocks(unlocks(true));
    collection.owned = {};
    await nextTick();
    // No status yet: the remembered unlock stands.
    expect(root.attrs.get("data-theme")).toBe("aulos");
    status.value = { player: "p" } as unknown as PlayerStatus;
    await nextTick();
    await nextTick();
    expect(themeUnlocks.value.aulos).toBe(false);
    expect(root.attrs.has("data-theme")).toBe(false);
    expect(root.attrs.has("data-brand")).toBe(false);
    collection.owned = { ...ownedAll };
    await nextTick();
    await nextTick();
    expect(root.attrs.get("data-theme")).toBe("aulos");
    expect(root.attrs.get("data-brand")).toBe("aulos");
    expect(settings.theme).toBe("aulos");
  });
});
