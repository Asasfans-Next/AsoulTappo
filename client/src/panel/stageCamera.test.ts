import { describe, expect, it } from "vitest";
import { cropPlace, easeInOut, fitPlace, mixPlace, subjectAt, type StageCamera } from "./stageCamera";

const cam: StageCamera = {
  fps: 10, width: 1920, height: 800, at: 0.4,
  intro: { end: 1, x: 1000, span: 1250, at: 0.32 },
  x: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 600, 700, 1900, 1900],
};
const box = { x: 0, y: 0, w: 540, h: 620 };

describe("stage camera", () => {
  it("follows the member between frames, and the logo in the intro", () => {
    expect(subjectAt(cam, 0.5)).toBe(1000);
    expect(subjectAt(cam, 1.05)).toBeCloseTo(650);
    expect(subjectAt(cam, 99)).toBe(1900);
  });

  it("cuts a window as tall as the clip, the member at `at` of its width, inside the clip", () => {
    const p = cropPlace(cam, 1.0, box);
    expect(p.k).toBeCloseTo(620 / 800);
    const w = box.w / p.k;
    expect(-p.x / p.k + 0.4 * w).toBeCloseTo(600);
    expect(p.y).toBeCloseTo(0);
    // Near the clip's edge the window stops at it.
    const edge = cropPlace(cam, 1.25, box);
    expect(-edge.x / edge.k + w).toBeCloseTo(1920);
  });

  it("frames the logo wide: its span in view, the clip in the box's middle from top to bottom", () => {
    const p = cropPlace(cam, 0.2, box);
    expect(p.k).toBeCloseTo(540 / 1250);
    expect(p.y).toBeCloseTo((620 - 800 * p.k) / 2);
    expect(-p.x / p.k + 0.32 * 1250).toBeCloseTo(1000);
  });

  it("fits the whole clip in the panel, and moves evenly from there to the window", () => {
    const panel = { x: -170, y: 0, w: 980, h: 700 };
    const f = fitPlace(cam, panel);
    expect(f.k).toBeCloseTo(980 / 1920);
    expect(f.x).toBeCloseTo(-170);
    expect(f.y).toBeCloseTo((700 - 800 * f.k) / 2);
    const c = cropPlace(cam, 1.0, box);
    expect(mixPlace(f, c, 0)).toEqual(f);
    expect(mixPlace(f, c, 1)).toEqual(c);
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
  });
});
