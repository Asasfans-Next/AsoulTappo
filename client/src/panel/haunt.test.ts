import { afterEach, describe, expect, it, vi } from "vitest";
import {
  aftershock, DECODE_STEPS, decodeAt, decodeInto, factLines, FRAME_MS, framesMs, HAUNTS, hauntDelay, hauntFrames, hauntTarget,
  lockFrames, SPOT_BUGS, spotBugAt,
} from "./haunt";
import { NOISE } from "./signalText";

/** A seeded stand-in for Math.random. */
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

describe("the Aulos draw haunted", () => {
  it("ends every way of breaking up at rest, frame by frame", () => {
    for (const kind of [...HAUNTS, ...SPOT_BUGS]) {
      const frames = hauntFrames(kind, 1, seeded(7));
      expect(frames[0]!.offset).toBe(0);
      expect(frames.at(-1)).toMatchObject({ offset: 1, translate: "0 0", clipPath: "inset(0)", filter: "none", opacity: 1 });
      for (const f of frames) {
        expect(f.easing).toBe("steps(1, end)");
        expect(Object.keys(f).sort()).toEqual(["clipPath", "easing", "filter", "offset", "opacity", "translate"]);
      }
      expect(framesMs(frames)).toBe((frames.length - 1) * FRAME_MS);
    }
  });

  it("breaks a spotlit card up about halfway in, and sometimes again where it rests", () => {
    for (let i = 0; i < 50; i++) {
      const at = spotBugAt(560, seeded(i));
      expect(at).toBeGreaterThanOrEqual(224);
      expect(at).toBeLessThanOrEqual(392);
    }
    const again = Array.from({ length: 200 }, (_, i) => aftershock(seeded(i + 1)));
    expect(again.some((a) => a === null)).toBe(true);
    for (const a of again) if (a !== null) expect(a).toBeGreaterThanOrEqual(1200);
  });

  it("turns a tile soon after the deal, then every few seconds", () => {
    expect(hauntDelay(true, () => 0)).toBe(900);
    expect(hauntDelay(true, () => 0.999)).toBeLessThan(2300);
    expect(hauntDelay(false, () => 0)).toBe(3000);
    expect(hauntDelay(false, () => 0.999)).toBeLessThan(7000);
  });

  it("does not turn the same tile twice running while there is another", () => {
    expect(hauntTarget([], 0)).toBeNull();
    expect(hauntTarget([3], 3)).toBe(3);
    for (let i = 0; i < 30; i++) expect(hauntTarget([1, 2, 3], 2, seeded(i))).not.toBe(2);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("brings lettering through the signal from the left, then lets go of it", () => {
    vi.useFakeTimers();
    const seen: (string | null)[] = [];
    const stop = decodeInto("夜的终章", 300, (now) => seen.push(now));
    expect([...seen[0]!].every((c) => NOISE.includes(c))).toBe(true);
    vi.advanceTimersByTime(299);
    expect(seen).toHaveLength(1);
    vi.advanceTimersByTime(1 + (DECODE_STEPS - 2) * FRAME_MS);
    expect(seen.at(-1)).toBeNull();
    expect(seen).toHaveLength(DECODE_STEPS);
    for (const now of seen.slice(0, -1)) expect([...now!]).toHaveLength(4);
    expect(seen.some((now) => now?.startsWith("夜的") && !now.endsWith("章"))).toBe(true);
    stop();

    const cut: (string | null)[] = [];
    const halt = decodeInto("贝拉", 100, (now) => cut.push(now));
    halt();
    vi.advanceTimersByTime(2000);
    expect(cut).toHaveLength(1);
  });

  it("decodes a turned tile's title once its face is round, and dealt ones as they land", () => {
    expect(decodeAt(3, true)).toBe(decodeAt(9, true));
    expect(decodeAt(1, false)).toBeLessThan(decodeAt(2, false));
    expect(decodeAt(40, false)).toBe(decodeAt(14, false));
  });

  it("brings a draw's facts through top to bottom, the shards line only when there are shards", () => {
    const plain = factLines({ kind: "小隐藏", title: "夜的终章", who: "贝拉", fresh: false, shards: 0 });
    expect(plain.map(([line]) => line)).toEqual(["kind", "title", "who", "own"]);
    expect(plain[3]![1]).toBe("已拥有");
    const paid = factLines({ kind: "小隐藏", title: "夜的终章", who: "贝拉", fresh: true, shards: 360 });
    expect(paid.map(([, text]) => text)).toEqual(["小隐藏", "夜的终章", "贝拉", "首次获得", "自动兑换", "+360", "碎片"]);
    const at = paid.map(([, , ms]) => ms);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("draws a skin's ghosts in on it, side to side, together on the last frame", () => {
    const frames = lockFrames(46, 9, seeded(3));
    expect(frames).toHaveLength(10);
    expect(frames.at(-1)).toMatchObject({ offset: 1, filter: "none" });
    const apart = frames.slice(0, -1).map((f) => Number(/drop-shadow\((-?\d+)px/.exec(String(f.filter))![1]));
    for (let i = 1; i < apart.length; i++) expect(Math.sign(apart[i]!)).toBe(-Math.sign(apart[i - 1]!));
    expect(Math.abs(apart[0]!)).toBeGreaterThan(Math.abs(apart.at(-1)!));
  });
});
