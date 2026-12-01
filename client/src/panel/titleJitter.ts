// The digital jitter of a pool title whose lettering is drawn for one (characters.ts, `posterTitle.jitter`), played by
// BannerStage.vue: the word rests, and now and then for a moment slices of it slip sideways over cyan and magenta
// copies of themselves while copies of the whole word stand apart behind it, a frame held at a time.

/** One loop of the jitter. */
export const JITTER_MS = 10000;
/** Each frame: when it starts (ms into the loop), the slices that slip in it (top and bottom in % of the title's height,
 *  how far in % of its width; never overlapping), and how far the word's cyan and magenta copies stand from it (% of its
 *  width). A frame with nothing slipping ends a burst, and the word rests until the next. */
export const JITTER_FRAMES: readonly (readonly [number, readonly (readonly [number, number, number])[], number])[] = [
  [1200, [[27, 37, 4.2], [64, 73, -2.6]], 0.5],
  [1270, [[30, 35, -3.2], [56, 68, 3.6], [79, 85, 6]], 0.8],
  [1350, [[44, 53, 2.2]], 0.35],
  [1420, [], 0],
  [4600, [[17, 24, 2.2], [50, 61, -4.6]], 0.6],
  [4690, [[53, 59, 2.8]], 0.3],
  [4760, [], 0],
  [7900, [[33, 46, 5.2], [71, 78, -3]], 0.7],
  [7970, [[36, 42, -2.2], [58, 67, 4.2]], 0.5],
  [8050, [[0, 100, 1.1]], 1],
  [8120, [[23, 30, -5.2]], 0.6],
  [8200, [], 0],
];
/** The most slices slipping at once: the slice layers there are. */
export const JITTER_SLICES = Math.max(...JITTER_FRAMES.map(([, slices]) => slices.length));
/** How opaque the word's copies are while they stand apart. */
const GHOST = 0.85;

/** The word less the slices slipping out of it, cut as `polygon()` with as many cuts in every frame. */
export function restOf(slices: readonly (readonly [number, number, number])[]): string {
  const points = ["0% 0%", "100% 0%"];
  const bands = [...slices].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < JITTER_SLICES; i++) {
    const [t, b] = bands[i] ?? [100, 100];
    points.push(`100% ${t}%`, `0% ${t}%`, `0% ${b}%`, `100% ${b}%`);
  }
  points.push("100% 100%", "0% 100%");
  return `polygon(${points.join(", ")})`;
}
/** A slice, wide enough to slip and keep its copies. */
const band = (t: number, b: number) => `polygon(-20% ${t}%, 120% ${t}%, 120% ${b}%, -20% ${b}%)`;

export interface JitterKeyframes {
  /** The word itself. */
  word: Keyframe[];
  /** Its copies behind it. */
  cyan: Keyframe[];
  magenta: Keyframe[];
  /** Each slice layer. */
  slices: Keyframe[][];
}

/** Each layer's keyframes over the loop, each held until the next. */
export function jitterKeyframes(): JitterKeyframes {
  const held = { easing: "steps(1, end)" };
  const out: JitterKeyframes = { word: [], cyan: [], magenta: [], slices: Array.from({ length: JITTER_SLICES }, () => []) };
  const still = { opacity: 0, clipPath: band(0, 0), transform: "none" };
  const frame = (offset: number, slices: readonly (readonly [number, number, number])[], split: number) => {
    out.word.push({ offset, ...held, clipPath: restOf(slices) });
    out.cyan.push({ offset, ...held, opacity: split ? GHOST : 0, transform: `translateX(${-split}%)` });
    out.magenta.push({ offset, ...held, opacity: split ? GHOST : 0, transform: `translateX(${split}%)` });
    out.slices.forEach((k, i) => {
      const s = slices[i];
      k.push({ offset, ...held, ...(s ? { opacity: 1, clipPath: band(s[0], s[1]), transform: `translateX(${s[2]}%)` } : still) });
    });
  };
  frame(0, [], 0);
  for (const [ms, slices, split] of JITTER_FRAMES) frame(ms / JITTER_MS, slices, split);
  frame(1, [], 0);
  return out;
}
