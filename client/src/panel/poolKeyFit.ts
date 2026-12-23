/**
 * How the pool keys (PoolTabs.vue) keep to one row: as they are while they fit; else on the tighter gap, with each key's
 * sides drawn in to what the row leaves, down to MIN_PAD; past that they wrap as they are.
 */

/** A small tab key's side padding (`.ui-tab.small` in ui/tokens.css). */
export const KEY_PAD = 12;
/** The gap the keys close to when drawn in (`.pool-tabs.tight`). */
export const TIGHT_GAP = 6;
/** The least side padding a key is drawn in to. */
export const MIN_PAD = 7;
/** Room kept for the browser's rounding of the widths. */
const SPARE = 0.5;

/**
 * The side padding that keeps keys that do not fit as they are, with names `names` wide, to one row `room` wide, in CSS
 * pixels on a quarter pixel: null when even MIN_PAD would not do and they wrap.
 */
export function poolKeyPad(room: number, names: readonly number[]): number | null {
  const n = names.length;
  if (n < 2 || !(room > 0)) return null;
  const text = names.reduce((sum, w) => sum + w, 0);
  const pad = Math.floor(((room - SPARE - text - (n - 1) * TIGHT_GAP) / (2 * n)) * 4) / 4;
  return pad >= MIN_PAD ? Math.min(pad, KEY_PAD) : null;
}

/**
 * The side padding for the keys of the row `el` (`.pool-tabs`), or null for keys as they are.
 *
 * They are measured as they are, never as drawn in: where the row shrinks around its keys (beside the key to every
 * event, photo/EventsKey.vue) its width follows from their padding, and fitting them to that would draw them in further
 * every frame. Whether they fit is what the browser made of it, a second row or none: on a display scaled to 125% widths
 * fall between pixels, and rounded they do not add up. A transform on the way (a stage's entrance) is taken back out.
 */
export function fitPoolKeys(el: HTMLElement): number | null {
  const drawn = el.classList.contains("tight");
  if (drawn) el.classList.remove("tight");
  try {
    const keys = [...el.querySelectorAll<HTMLElement>(".pool-tab")];
    const first = keys[0], last = keys[keys.length - 1];
    if (!first || !last || last.offsetTop <= first.offsetTop) return null;
    const room = parseFloat(getComputedStyle(el).width);
    const scale = el.getBoundingClientRect().width / room || 1;
    const names = [...el.querySelectorAll<HTMLElement>(".pool-tab > .name")];
    return poolKeyPad(room, names.map((n) => n.getBoundingClientRect().width / scale));
  } finally {
    if (drawn) el.classList.add("tight");
  }
}
