import { afterEach, expect, test, vi } from "vitest";
import { isReactive, ref } from "vue";
import { createMemoryStorage } from "./test-helpers";
import type { PerformanceDTO } from "./asfm";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("导入入口只恢复本地状态，播放时钟与其他镜像数据分开", async () => {
  const storage = createMemoryStorage();
  storage.setItem("asoultappo.fm.settings.v1", JSON.stringify({ queueEnd: "stop" }));
  storage.setItem("asoultappo.fm.player.v1", JSON.stringify({
    queue: [{ id: "42", title: "歌", members: [], neteaseSongId: "42", durationMs: 90_000 }],
    currentIndex: 0, currentTimeSec: 26, audioTargetKey: "netease",
  }));
  const write = vi.spyOn(storage, "setItem");
  const create = vi.fn();
  const listen = vi.fn();
  const fetch = vi.fn();
  vi.stubGlobal("window", { localStorage: storage, addEventListener: listen });
  vi.stubGlobal("document", { createElement: create, addEventListener: listen });
  vi.stubGlobal("fetch", fetch);
  const interval = vi.spyOn(globalThis, "setInterval");
  const fm = await import("./index");
  expect(create).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(listen).not.toHaveBeenCalled();
  expect(interval).not.toHaveBeenCalled();
  expect(fm.settings.queueEnd).toBe("stop");
  expect(fm.playerState.isPlaying).toBe(false);
  expect(fm.fmClock.currentTimeSec).toBe(26);
  expect(Object.values(fm.fmMirrorState).every(isReactive)).toBe(true);
  const snapshot = JSON.stringify(fm.fmMirrorState);
  expect(snapshot).not.toContain("currentTimeSec");
  expect(snapshot).not.toContain("bufferedSec");
  fm.fmOperations.seekTo(30);
  expect(JSON.stringify(fm.fmMirrorState)).toBe(snapshot);
  expect(fm.fmClock.currentTimeSec).toBe(30);
  fm.clearQueue();
});

test("收藏操作跨窗口序列化，换号后撤销失效，停止同步后解除监听", async () => {
  const fm = await import("./index");
  const token = ref<string | null>(null);
  const storage = createMemoryStorage();
  const win = Object.assign(new EventTarget(), { localStorage: storage });
  vi.stubGlobal("window", win);
  const fetch = vi.fn(async () => Response.json({ items: [] }));
  vi.stubGlobal("fetch", fetch);
  fm.setFmLibraryAccess({ base: () => "https://main.example", token: () => token.value });
  expect(fetch).not.toHaveBeenCalled();
  const stop = fm.startFmLibrarySync();
  await fm.favorites.whenIdle();
  expect(fm.favoritesStatus.value.source).toBe("guest");
  const track = { id: "p", title: "歌", members: ["嘉然"] } as PerformanceDTO;
  fm.fmOperations.toggleFavoriteWithNotice(track);
  expect(fm.favoriteIds.value.has("p")).toBe(true);
  expect(JSON.parse(storage.getItem("asoultappo.fm.favorites.v1")!)).toEqual([track]);
  const [notice] = JSON.parse(JSON.stringify(fm.fmMirrorState.fmNotices));
  expect(notice).toMatchObject({ text: "已收藏", action: { op: "undoFavorite", label: "撤销" } });
  fm.dismissFmNotice();
  token.value = "private-value";
  await fm.favorites.whenIdle();
  expect(fm.favoritesStatus.value).toEqual({ source: "account", loaded: true, error: null });
  expect(fm.favoriteItems.value).toEqual([]);
  expect(fm.localFavoriteCount.value).toBe(1);
  expect(JSON.stringify(fm.fmMirrorState)).not.toContain(token.value);
  fm.fmOperations.undoFavorite(notice.action.args[0], notice.action.args[1]);
  expect(fm.fmNotices[0].text).toBe("登录状态已经变化，撤销没有执行");
  stop();
  token.value = "next";
  await fm.favorites.whenIdle();
  expect(fetch).toHaveBeenCalledTimes(1);
});
