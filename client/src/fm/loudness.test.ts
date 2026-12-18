import { expect, test } from "vitest";
import { StereoLevel } from "./loudness-dsp";
import { computeNormalizedVolume } from "./player-store";

test("static gain stays continuous across zero and keeps the slider reference", () => {
  for (const db of [-6, -0.01, 0, 0.01]) {
    expect(computeNormalizedVolume(0.6, db)).toBeCloseTo(0.6 * 10 ** (db / 20), 6);
  }
});

test("a loud entrance recovers quickly without clipping or changing stereo balance", () => {
  const dsp = new StereoLevel(48000);
  const input = new Float32Array(48000);
  const right = new Float32Array(input.length);
  const leftOut = new Float32Array(input.length);
  const rightOut = new Float32Array(input.length);
  function play(db: number, range: number) {
    for (let i = 0; i < input.length; i++) {
      input[i] = Math.SQRT2 * 10 ** (db / 20) * Math.sin(2 * Math.PI * i / 64);
      right[i] = -input[i];
    }
    dsp.process(input, right, leftOut, rightOut, range);
  }
  for (let i = 0; i < 6; i++) play(-30, 10);
  expect(dsp.gainDb).toBeGreaterThan(9);
  play(-10, 10);
  expect(leftOut.every((v, i) => Math.abs(v) <= 0.842 && v === -rightOut[i])).toBe(true);
  const window = leftOut.subarray(2400, 4800);
  expect(10 * Math.log10(window.reduce((sum, v) => sum + v * v, 0) / window.length)).toBeLessThan(-12);
  dsp.reset();
  expect(dsp.gainDb).toBe(0);
  play(0, 0);
  expect(leftOut.every((v) => Math.abs(v) <= 0.842)).toBe(true);
  expect(dsp.gainDb).toBe(0);
});
