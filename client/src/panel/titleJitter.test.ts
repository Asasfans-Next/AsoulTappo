import { describe, expect, it } from "vitest";
import { JITTER_FRAMES, JITTER_MS, JITTER_SLICES, jitterKeyframes, restOf } from "./titleJitter";

describe("the title's jitter", () => {
  it("bursts a few times a loop and rests in between, in short frames", () => {
    const starts = JITTER_FRAMES.map(([ms]) => ms);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(starts[0]).toBeGreaterThan(0);
    expect(starts.at(-1)).toBeLessThan(JITTER_MS);
    // Every burst ends with a frame where nothing slips.
    expect(JITTER_FRAMES.at(-1)![1]).toEqual([]);
    const bursts = JITTER_FRAMES.filter(([, slices]) => !slices.length).length;
    expect(bursts).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < JITTER_FRAMES.length; i++) {
      const gap = JITTER_FRAMES[i]![0] - JITTER_FRAMES[i - 1]![0];
      if (JITTER_FRAMES[i - 1]![1].length) expect(gap).toBeLessThanOrEqual(120);
      else expect(gap).toBeGreaterThanOrEqual(2000);
    }
  });

  it("slips slices that lie on the title and do not overlap", () => {
    for (const [, slices] of JITTER_FRAMES) {
      const bands = [...slices].sort((a, b) => a[0] - b[0]);
      for (const [i, [t, b]] of bands.entries()) {
        expect(t).toBeGreaterThanOrEqual(0);
        expect(b).toBeLessThanOrEqual(100);
        expect(b).toBeGreaterThan(t);
        if (i) expect(t).toBeGreaterThanOrEqual(bands[i - 1]![1]);
      }
    }
  });

  it("holds every layer frame by frame over the whole loop, the word whole at rest", () => {
    const k = jitterKeyframes();
    const layers = [k.word, k.cyan, k.magenta, ...k.slices];
    expect(k.slices).toHaveLength(JITTER_SLICES);
    for (const frames of layers) {
      expect(frames).toHaveLength(JITTER_FRAMES.length + 2);
      expect(frames[0]!.offset).toBe(0);
      expect(frames.at(-1)!.offset).toBe(1);
      expect(frames.every((f) => f.easing === "steps(1, end)")).toBe(true);
    }
    expect(k.word[0]!.clipPath).toBe(restOf([]));
    expect(k.word.at(-1)!.clipPath).toBe(restOf([]));
    expect([k.cyan[0]!.opacity, k.magenta[0]!.opacity, ...k.slices.map((s) => s[0]!.opacity)]).toEqual(Array(2 + JITTER_SLICES).fill(0));
  });

  it("cuts the slipping slices out of the word, with as many points in every frame", () => {
    const whole = restOf([]);
    const cut = restOf([[30, 40, 3], [60, 70, -2]]);
    expect(cut).toContain("100% 30%, 0% 30%, 0% 40%, 100% 40%");
    expect(cut.split(",")).toHaveLength(whole.split(",").length);
  });
});
