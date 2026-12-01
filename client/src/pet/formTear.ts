// The digital tear of a two-form skin that changes form so (characters.ts, `form.glitch`), drawn by PetView.vue: bands
// of the picture left and the one coming slip sideways over each other for TEAR_MS.

/** How long a tear lasts. */
export const TEAR_MS = 360;
/** Each band slips up to this many % of the picture's width either way. */
export const TEAR_JOLT = 2.6;
/** Fine bands across the picture (top and height, in % of it), alternately of the picture coming and the one left. */
const TEAR_BANDS = [[7, 2], [14, 1.2], [22, 3], [31, 1], [38, 2.4], [47, 1.4], [55, 3], [63, 1], [71, 2], [80, 1.6], [88, 2.4]] as const;

export interface FormTear {
  /** The picture left and the one coming. */
  from: string;
  to: string;
  /** Each band's place and its two slips, as CSS variables. */
  bands: Record<string, string>[];
}
interface Shown { on: boolean; name: string }

/**
 * The tear for a pet going from `was` to `now`: none where it became another skin or its form did not change, nor for a
 * skin without both `pictures` (one that fades, or any with motion reduced).
 */
export function formTear(now: Shown, was: Shown, pictures: { first: string; second: string } | null, random = Math.random): FormTear | null {
  if (!pictures || now.name !== was.name || now.on === was.on) return null;
  return {
    from: now.on ? pictures.first : pictures.second,
    to: now.on ? pictures.second : pictures.first,
    bands: tearBands(random),
  };
}

/** The bands of a tear from one picture to another (a pool's standees, panel/Standee.vue, tear so too). */
export function tearBands(random = Math.random): Record<string, string>[] {
  const jolt = () => Math.round((random() * 2 - 1) * TEAR_JOLT * 10) / 10;
  return TEAR_BANDS.map(([top, h]) => ({ "--top": `${top}%`, "--bottom": `${100 - top - h}%`, "--a": `${jolt()}%`, "--b": `${jolt()}%` }));
}
