// Over the Aulos stage a draw is haunted by the series' signal (RevealScene.vue, RevealSpotlight.vue, RevealTile.vue):
// a spotlit card other than a legend breaks up once on its way in, and sometimes again where it rests, and now and then
// one of the board's tiles turns strange for a moment. Frames are held FRAME_MS, as the series' jitter (titleJitter.ts).
// They move only translate, clip-path, filter and opacity, so they lie over the cards' own transforms and animations
// and leave them as they were.

/** Each frame is held this long. */
export const FRAME_MS = 70;

/** What happens to a tile: torn into slipping bands, turned negative, thrown aside with its ghosts, its name garbled,
 *  or gone for a blink. */
export const HAUNTS = ["tear", "invert", "slip", "garble", "blink"] as const;
export type Haunt = (typeof HAUNTS)[number];
/** What happens to a spotlit card: torn, its signal lost to black, or turned negative. */
export const SPOT_BUGS = ["tear", "lost", "invert"] as const;
export type SpotBug = (typeof SPOT_BUGS)[number];

import { garbleFrames } from "./signalText";

const SPLIT = "drop-shadow(-4px 0 rgb(64 236 255 / 0.9)) drop-shadow(4px 0 rgb(255 52 196 / 0.9))";
const NEGATIVE = "invert(1) hue-rotate(180deg)";
const REST: Keyframe = { translate: "0 0", clipPath: "inset(0)", filter: "none", opacity: 1 };

export function pickOf<T>(list: readonly T[], rnd: () => number = Math.random): T {
  return list[Math.floor(rnd() * list.length)]!;
}

/** How long until the next tile turns: soon after the board is dealt, then every few seconds. */
export function hauntDelay(first: boolean, rnd: () => number = Math.random): number {
  return Math.round(first ? 900 + rnd() * 1300 : 3000 + rnd() * 4000);
}

/** When a spotlit card breaks up on its way in, ms into its flight `inMs` long: about halfway. */
export function spotBugAt(inMs: number, rnd: () => number = Math.random): number {
  return Math.round(inMs * (0.4 + rnd() * 0.3));
}

/** When it breaks up again where it rests, ms after landing, or null for once only (a little under half the time). */
export function aftershock(rnd: () => number = Math.random): number | null {
  return rnd() < 0.45 ? Math.round(1200 + rnd() * 2400) : null;
}

/** Frames a line of lettering takes to come through the signal, from all noise to all there. */
export const DECODE_STEPS = 9;
/**
 * Plays `text` coming through the signal into `set`: all noise until `after` ms, then a few more characters each frame
 * from the left, and `null` once it is all there. Returns what stops it where it is.
 */
export function decodeInto(text: string, after: number, set: (shown: string | null) => void): () => void {
  const frames = garbleFrames("", text, DECODE_STEPS);
  let step = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = () => {
    step += 1;
    const done = step >= frames.length - 1;
    set(done ? null : frames[step]!);
    if (!done) timer = setTimeout(next, FRAME_MS);
  };
  set(frames[0]!);
  timer = setTimeout(next, after);
  return () => clearTimeout(timer);
}

/** When a tile's title starts coming through, ms after it turns (`turned`: once its face has come round) or after the
 *  board is dealt (one after another, as the tiles land). */
export function decodeAt(index: number, turned: boolean): number {
  return turned ? 280 : 320 + Math.min(index, 14) * 42;
}

/** The tile to turn next out of `candidates`, not the one turned last while there is another; null with none. */
export function hauntTarget(candidates: readonly number[], last: number, rnd: () => number = Math.random): number | null {
  const pool = candidates.length > 1 ? candidates.filter((i) => i !== last) : candidates;
  return pool.length ? pickOf(pool, rnd) : null;
}

const px = (n: number) => `${Math.round(n)}px`;
const side = (rnd: () => number) => (rnd() < 0.5 ? -1 : 1);
/** A horizontal band of the element, `h` of its height, somewhere in it. */
function band(rnd: () => number, h: number): string {
  const top = Math.round(rnd() * (100 - h));
  return `inset(${top}% 0 ${100 - h - top}% 0)`;
}

/** The held frames of `kind`, `scale` times as far for a large card, ending at rest; with step easing. */
export function hauntFrames(kind: Haunt | SpotBug, scale = 1, rnd: () => number = Math.random): Keyframe[] {
  const s = scale;
  let frames: Keyframe[];
  switch (kind) {
    case "tear":
      frames = Array.from({ length: 5 + Math.floor(rnd() * 3) }, (_, i) => ({
        translate: `${px(side(rnd) * (4 + rnd() * 10) * s)} 0`,
        clipPath: i % 2 ? band(rnd, 30 + rnd() * 40) : "inset(0)",
        filter: SPLIT,
      }));
      break;
    case "invert":
      frames = [
        { filter: NEGATIVE, translate: `${px(side(rnd) * 3 * s)} 0` },
        { filter: "none", translate: "0 0" },
        { filter: `${NEGATIVE} ${SPLIT}`, translate: `${px(side(rnd) * 5 * s)} 0` },
        { filter: NEGATIVE },
      ];
      break;
    case "slip": {
      const d = side(rnd);
      frames = [
        { translate: `${px(d * 10 * s)} ${px(-3 * s)}`, filter: SPLIT },
        { translate: `${px(-d * 7 * s)} ${px(2 * s)}`, filter: SPLIT },
        { translate: `${px(d * 4 * s)} 0`, filter: "none" },
        { translate: `${px(-d * 2 * s)} 0`, filter: SPLIT },
        { translate: "0 0", filter: "none" },
      ];
      break;
    }
    case "lost":
      frames = [
        { filter: "brightness(0.06) contrast(2)", clipPath: "inset(0)" },
        { filter: "brightness(0.06) contrast(2)", clipPath: band(rnd, 70) },
        { filter: `brightness(1.8) saturate(0) ${SPLIT}`, translate: `${px(side(rnd) * 8 * s)} 0` },
        { filter: "brightness(0.06)", translate: "0 0" },
        { filter: SPLIT, clipPath: band(rnd, 55), translate: `${px(side(rnd) * 6 * s)} 0` },
        { filter: "none", clipPath: "inset(0)", translate: "0 0" },
      ];
      break;
    case "blink":
      frames = [{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }];
      break;
    case "garble":
      frames = [{ filter: SPLIT }, { filter: "none" }, { filter: SPLIT, translate: `${px(side(rnd) * 2 * s)} 0` }];
      break;
  }
  const all = [...frames, REST];
  return all.map((f, i) => ({ ...REST, ...f, offset: i / (all.length - 1), easing: "steps(1, end)" }));
}

/** How long `frames` (hauntFrames) take to play out: a held frame each, the last one only reached. */
export function framesMs(frames: readonly Keyframe[]): number {
  return (frames.length - 1) * FRAME_MS;
}

/** The cyan and magenta ghosts of a skin's desk scene drawing in on it over its flight (RevealSpotlight.vue `finale`):
 *  `px` apart at first, jumping from side to side as they close, together on the last frame. */
export function lockFrames(px = 46, steps = 9, rnd: () => number = Math.random): Keyframe[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const d = i === steps ? 0 : Math.round(px * (1 - i / steps) * (0.75 + rnd() * 0.5)) * (i % 2 ? -1 : 1);
    return {
      filter: d ? `drop-shadow(${-d}px 0 rgb(64 236 255 / 0.85)) drop-shadow(${d}px 0 rgb(255 52 196 / 0.85))` : "none",
      offset: i / steps,
      easing: "steps(1, end)",
    };
  });
}

/** The lines of a drawn thing's facts, as they come through the signal one after another (decodeInto). */
export type FactLine = "kind" | "title" | "who" | "own" | "swap" | "amount" | "unit";
/** Each line of `facts` with its text and when it starts coming through, ms after the first. */
export function factLines(facts: { kind: string; title: string; who: string; fresh: boolean; shards: number }):
  [FactLine, string, number][] {
  return [
    ["kind", facts.kind, 0],
    ["title", facts.title, 90],
    ["who", facts.who, 200],
    ["own", facts.fresh ? "首次获得" : "已拥有", 290],
    ...(facts.shards ? [["swap", "自动兑换", 360], ["amount", `+${facts.shards}`, 400], ["unit", "碎片", 440]] as [FactLine, string, number][] : []),
  ];
}
