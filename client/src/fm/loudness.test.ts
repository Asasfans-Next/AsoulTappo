import { expect, test } from "vitest";
import { StereoLevel } from "./loudness-dsp";
import { computeNormalizedVolume } from "./player-store";

test("static gain stays continuous across zero and keeps the slider reference", () => {
  for (const db of [-6, -0.01, 0, 0.01]) {
    expect(computeNormalizedVolume(0.6, db)).toBeCloseTo(0.6 * 10 ** (db / 20), 6);
  }
});

function tone(dsp: StereoLevel, seconds = 1) {
  const input = new Float32Array(Math.round(48000 * seconds));
  const right = new Float32Array(input.length);
  const leftOut = new Float32Array(input.length);
  const rightOut = new Float32Array(input.length);
  const rms = (from: number, to: number) => {
    const window = leftOut.subarray(from, to);
    return 10 * Math.log10(window.reduce((sum, v) => sum + v * v, 0) / window.length);
  };
  function play(db: number, range: number) {
    for (let i = 0; i < input.length; i++) {
      input[i] = Math.SQRT2 * 10 ** (db / 20) * Math.sin(2 * Math.PI * i / 64);
      right[i] = -input[i];
    }
    dsp.process(input, right, leftOut, rightOut, range);
  }
  return { leftOut, rightOut, rms, play };
}

test("a loud entrance is held under the ceiling at once without clipping or changing stereo balance", () => {
  const dsp = new StereoLevel(48000);
  const { leftOut, rightOut, rms, play } = tone(dsp);
  for (let i = 0; i < 6; i++) play(-30, 10);
  expect(dsp.gainDb).toBeGreaterThan(9);
  play(-10, 10);
  expect(leftOut.every((v, i) => Math.abs(v) <= 0.842 && v === -rightOut[i])).toBe(true);
  expect(rms(2400, 4800)).toBeLessThan(-8);
  for (let i = 0; i < 6; i++) play(-10, 10);
  expect(rms(0, 48000)).toBeLessThan(-14);
  dsp.reset();
  expect(dsp.gainDb).toBe(0);
  play(0, 0);
  expect(leftOut.every((v) => Math.abs(v) <= 0.842)).toBe(true);
  expect(dsp.gainDb).toBe(0);
});

test("a stronger phrase in levelled music barely moves the gain", () => {
  const dsp = new StereoLevel(48000);
  const { play } = tone(dsp, 0.1);
  for (let i = 0; i < 100; i++) play(-26, 10);
  const before = dsp.gainDb;
  let lowest = before;
  for (let i = 0; i < 4; i++) {
    play(-20, 10);
    lowest = Math.min(lowest, dsp.gainDb);
  }
  for (let i = 0; i < 20; i++) {
    play(-26, 10);
    lowest = Math.min(lowest, dsp.gainDb);
  }
  expect(before - lowest).toBeLessThan(1);
});
