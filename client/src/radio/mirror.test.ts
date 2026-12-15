import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
});

async function windowState() {
  vi.resetModules();
  const mirror = await import("./mirror");
  const player = await import("../fm/player-store");
  const notify = await import("../fm/notify");
  const settings = await import("../fm/settings-store");
  return { ...mirror, player, notify, settings };
}

const track = (id: string) => ({ id, title: `t${id}`, members: [], durationMs: 1000 }) as never;

it("carries the desk's player, queue, settings and notices to the panel, but not the panel's own layers", async () => {
  const desk = await windowState();
  desk.player.playerState.queue = [track("a"), track("b")];
  desk.player.playerState.currentIndex = 1;
  desk.player.playerState.isPlaying = true;
  desk.player.playerState.queueOpen = true;
  desk.settings.updateSettings({ lyricsAlign: "center" } as never);
  desk.notify.fmNotify("已收藏", { label: "撤销", op: "undoFavorite", args: ["a", 1] });
  const message = JSON.parse(JSON.stringify(Object.fromEntries(
    Object.entries(desk.fmMirrorSources).map(([key, source]) => [key, source()]),
  )));
  expect(message.fmPlayer.state).not.toHaveProperty("queueOpen");
  expect(message.fmPlayer.state).not.toHaveProperty("queue");

  const panel = await windowState();
  panel.player.playerState.queueOpen = false;
  panel.applyFmMirror(message);
  expect(panel.player.playerState.queue.map((t) => t.id)).toEqual(["a", "b"]);
  expect(panel.player.getCurrentTrack()?.id).toBe("b");
  expect(panel.player.playerState.isPlaying).toBe(true);
  expect(panel.player.playerState.queueOpen).toBe(false);
  expect(panel.settings.settings.lyricsAlign).toBe("center");
  expect(panel.notify.fmNotices).toEqual([{ text: "已收藏", action: { label: "撤销", op: "undoFavorite", args: ["a", 1] } }]);

  panel.applyFmClock({ currentTimeSec: 42, bufferedSec: 50 });
  expect(panel.player.fmClock.currentTimeSec).toBe(42);
});
