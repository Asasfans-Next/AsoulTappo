// The look of every window: the default paper, or the Aulos night that collecting the three Aulos skins unlocks. The
// setting (`theme`) is the player's pick; the look drawn is that pick only while it is unlocked, and an Aulos pick
// that is not (yet) unlocked draws the default without changing the setting. The look is a `data-theme` attribute on
// each window's root element; ui/tokens.css does the rest.

/** The looks the setting picks from. */
export const UI_THEMES = ["default", "aulos"] as const;
export type UiTheme = (typeof UI_THEMES)[number];

/** The skins (manifest `name`) that unlock the Aulos look, all three together. */
export const AULOS_THEME_SKINS = ["嘉然Aulos", "乃琳Aulos", "贝拉Aulos"] as const;

/** The stored setting as kept: anything but "aulos" is the default. */
export const cleanTheme = (raw: unknown): UiTheme => (raw === "aulos" ? "aulos" : "default");

/** Whether the Aulos look is unlocked: every skin of it owned, or the standalone edition, which owns everything. */
export function aulosThemeUnlocked(owns: (name: string) => boolean, standalone: boolean): boolean {
  return standalone || AULOS_THEME_SKINS.every(owns);
}

/** The look drawn for [theme] picked: an Aulos pick that is not unlocked draws the default. */
export const shownTheme = (theme: UiTheme, unlocked: boolean): UiTheme => (theme === "aulos" && unlocked ? "aulos" : "default");

/** What the look is written on: a window's root element, or a stand-in in tests. */
export interface ThemeRoot {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** Writes [theme] on [root]: `data-theme="aulos"`, and no attribute at all for the default. */
export function paintTheme(root: ThemeRoot, theme: UiTheme): void {
  if (theme === "default") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}
