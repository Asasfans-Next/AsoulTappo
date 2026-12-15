import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fmOutputLevel } from "../fm/output-level";
import { playerState } from "../fm/player-store";
import { startRadioFocus } from "./focus";
import { duckRadioFor } from "./hush";

let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  playerState.isPlaying = true;
  stop = startRadioFocus();
});
afterEach(() => {
  stop();
  playerState.isPlaying = false;
  vi.useRealTimers();
});

it("lowers the radio gradually over 80 ms", () => {
  duckRadioFor(300);
  expect(fmOutputLevel.scale).toBe(1);
  vi.advanceTimersByTime(40);
  expect(fmOutputLevel.scale).toBeCloseTo(0.675);
  vi.advanceTimersByTime(40);
  expect(fmOutputLevel.scale).toBe(0.35);
});

it("holds until 120 ms after the latest finish, then rises over 450 ms", () => {
  duckRadioFor(300);
  vi.advanceTimersByTime(150);
  duckRadioFor(400);
  vi.advanceTimersByTime(100);
  duckRadioFor(80);
  vi.advanceTimersByTime(420);
  expect(fmOutputLevel.scale).toBe(0.35);
  vi.advanceTimersByTime(150);
  expect(fmOutputLevel.scale).toBeCloseTo(0.35 + 0.65 / 3);
  vi.advanceTimersByTime(300);
  expect(fmOutputLevel.scale).toBe(1);
});

it("turns back down from the current level while rising", () => {
  duckRadioFor(300);
  vi.advanceTimersByTime(620);
  const rising = fmOutputLevel.scale;
  expect(rising).toBeGreaterThan(0.35);
  expect(rising).toBeLessThan(1);
  duckRadioFor(200);
  expect(fmOutputLevel.scale).toBeCloseTo(rising);
  vi.advanceTimersByTime(40);
  expect(fmOutputLevel.scale).toBeCloseTo((rising + 0.35) / 2);
  vi.advanceTimersByTime(40);
  expect(fmOutputLevel.scale).toBe(0.35);
});

it("leaves a paused radio alone", () => {
  playerState.isPlaying = false;
  duckRadioFor(300);
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(80);
  expect(fmOutputLevel.scale).toBe(1);
});
