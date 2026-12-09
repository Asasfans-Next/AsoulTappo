// The look of every window: the default paper, the dark look open to everyone, or the full Aulos look that collecting
// the three Aulos skins unlocks. The setting (`theme`) is the player's pick; an Aulos pick that is not (yet) unlocked
// draws the default without changing the setting. The dark look and the Aulos look share one palette, the graphite
// night: both write `data-theme="aulos"` on each window's root element, and ui/tokens.css does the rest. The Aulos look
// alone also writes `data-brand="aulos"`, for what belongs to the brand: the AULOS logo, the black alpaca, their glitch.

/** The looks the setting picks from. */
export const UI_THEMES = ["default", "dark", "aulos"] as const;
export type UiTheme = (typeof UI_THEMES)[number];

/** The skins (manifest `name`) that unlock the Aulos look, all three together. */
export const AULOS_THEME_SKINS = ["嘉然Aulos", "乃琳Aulos", "贝拉Aulos"] as const;

/** The stored setting as kept: anything but a known look is the default. */
export const cleanTheme = (raw: unknown): UiTheme => ((UI_THEMES as readonly unknown[]).includes(raw) ? (raw as UiTheme) : "default");

/** Whether the Aulos look is unlocked: every skin of it owned, or the standalone edition, which owns everything. */
export function aulosThemeUnlocked(owns: (name: string) => boolean, standalone: boolean): boolean {
  return standalone || AULOS_THEME_SKINS.every(owns);
}

/** The look drawn for [theme] picked: the dark look always, an Aulos pick only while [unlocked], else the default. */
export const shownTheme = (theme: UiTheme, unlocked: boolean): UiTheme =>
  theme === "dark" || (theme === "aulos" && unlocked) ? theme : "default";

/** What the look is written on: a window's root element, or a stand-in in tests. */
export interface ThemeRoot {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** Writes [theme] on [root]: `data-theme="aulos"` for the dark look and the Aulos look, `data-brand="aulos"` for the
 *  Aulos look only, and neither for the default. */
export function paintTheme(root: ThemeRoot, theme: UiTheme): void {
  if (theme === "default") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", "aulos");
  if (theme === "aulos") root.setAttribute("data-brand", "aulos");
  else root.removeAttribute("data-brand");
}
