import { afterEach, beforeEach, expect, it, vi } from "vitest";

let stop: (() => void) | undefined;
beforeEach(() => vi.resetModules());
afterEach(() => stop?.());

async function desk(playing: boolean) {
  const player = await import("../fm/player-store");
  const focus = await import("./focus");
  const level = await import("../fm/output-level");
  player.playerState.queue = [{ id: "a", title: "a", members: [], durationMs: 1000 } as never];
  player.playerState.currentIndex = 0;
  player.playerState.isPlaying = playing;
  stop = focus.startRadioFocus();
  return { player, focus, level };
}

it("pauses for another sound and plays on after it", async () => {
  const { player, focus } = await desk(true);
  focus.setRadioHush(true);
  expect(player.playerState.isPlaying).toBe(false);
  focus.setRadioHush(false);
  expect(player.playerState.isPlaying).toBe(true);
});

it("leaves a paused radio paused, and a choice made by hand meanwhile stands", async () => {
  const paused = await desk(false);
  paused.focus.setRadioHush(true);
  paused.focus.setRadioHush(false);
  expect(paused.player.playerState.isPlaying).toBe(false);
  stop?.();

  vi.resetModules();
  const { player, focus } = await desk(true);
  focus.setRadioHush(true);
  player.togglePlay();
  player.pause();
  focus.setRadioHush(false);
  expect(player.playerState.isPlaying).toBe(false);
});

it("keeps playing under the other sound while listening together, at a lower volume", async () => {
  const { player, focus, level } = await desk(true);
  focus.radioFocus.together = true;
  focus.setRadioHush(true);
  await Promise.resolve();
  expect(player.playerState.isPlaying).toBe(true);
  expect(level.fmOutputLevel.scale).toBeCloseTo(0.15);
  focus.setRadioHush(false);
  await Promise.resolve();
  expect(level.fmOutputLevel.scale).toBe(1);
});

it("the boss key pauses for good", async () => {
  const { player, focus } = await desk(true);
  focus.setRadioHush(true);
  focus.radioBossHidden();
  focus.setRadioHush(false);
  expect(player.playerState.isPlaying).toBe(false);
});
