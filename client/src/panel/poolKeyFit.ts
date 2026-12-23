/**
 * How the pool keys (PoolTabs.vue) keep to one row: as they are while they fit; else on the tighter gap, with each key's
 * sides drawn in to what the row leaves, down to MIN_PAD; past that they wrap as they are.
 */

/** A small tab key's side padding (`.ui-tab.small` in ui/tokens.css). */
export const KEY_PAD = 12;
/** The gap between the keys (`.pool-tabs`), and the one they close to when drawn in (`.pool-tabs.tight`). */
export const KEY_GAP = 8;
export const TIGHT_GAP = 6;
/** The least side padding a key is drawn in to. */
export const MIN_PAD = 7;
/** Room kept for the browser's rounding of the widths. */
const SPARE = 0.5;

/** The width that keys whose names are `names` wide take as they are, in whole CSS pixels. */
export function poolKeysWidth(names: readonly number[]): number {
  return Math.ceil(names.reduce((sum, w) => sum + w + 2 * KEY_PAD, 0) + (names.length - 1) * KEY_GAP);
}

/**
 * The side padding that keeps keys whose names are `names` wide to one row `room` wide, in CSS pixels on a quarter
 * pixel: null while they fit as they are, or when even MIN_PAD would not do and they wrap.
 */
export function poolKeyPad(room: number, names: readonly number[]): number | null {
  const n = names.length;
  if (n < 2 || !(room > 0)) return null;
  const text = names.reduce((sum, w) => sum + w, 0);
  if (text + n * 2 * KEY_PAD + (n - 1) * KEY_GAP <= room) return null;
  const pad = Math.floor(((room - SPARE - text - (n - 1) * TIGHT_GAP) / (2 * n)) * 4) / 4;
  return pad >= MIN_PAD ? Math.min(pad, KEY_PAD) : null;
}
