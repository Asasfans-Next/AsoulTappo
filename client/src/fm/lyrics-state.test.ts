import { afterEach, expect, test, vi } from "vitest";
import { nextTick } from "vue";
import { setFmApiBase } from "./api";
import type { PerformanceDTO } from "./asfm";
import { createLyricDisplay } from "./lyric-display";
import { createLyricsState } from "./lyrics-state";
import { choosePlaybackSource, clearQueue, fmClock, pause, playerState, playQueue, seekTo } from "./player-store";
import { deferred } from "./test-helpers";

const track = (id: string) => ({
  id, title: id, date: "2026-06-12", neteaseSongId: id, durationMs: 20000, hasLyrics: true,
}) as PerformanceDTO;

afterEach(() => {
  clearQueue();
  vi.unstubAllGlobals();
  setFmApiBase(null);
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("歌词显式启动，跟随时钟、点击跳转和导出字幕，停止后不再请求", async () => {
  const fetch = vi.fn(async () => Response.json({
    lrcText: "[00:01]第一句\n[00:03]第二句", hasLiveTimeline: true, audioSourceKind: "netease",
  }));
  vi.stubGlobal("fetch", fetch);
  setFmApiBase("https://fixture/fm/api");
  const state = createLyricsState(() => true);
  const display = createLyricDisplay(state);
  playQueue([track("a/b")]);
  await nextTick();
  expect(fetch).not.toHaveBeenCalled();
  const stop = state.startFmLyrics();
  expect(display.status.value).toBe("正在加载歌词");
  await flush();
  expect(state.mode.value).toBe("synced");
  expect(display.current.value).toBeNull();
  expect(display.next.value).toBe("第一句");
  seekTo(0.9);
  expect(display.current.value).toBe("第一句");
  pause();
  state.seekToLine(1);
  expect(fmClock.currentTimeSec).toBe(3);
  expect(playerState.isPlaying).toBe(true);
  expect(state.exportSrt()?.filename).toBe("a_b 2026-06-12.srt");
  expect(state.exportSrt()?.content).toContain("00:00:01,000 --> 00:00:03,000");
  stop();
  playQueue([track("b")]);
  await nextTick();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("参考歌词提供能滚动的备用音源，迟到的上一首歌词不覆盖新曲", async () => {
  const delayed = deferred<Response>();
  const fetch = vi.fn(async (url: string) => {
    if (url.includes("/old?")) return delayed.promise;
    return Response.json({
      lrcText: "[00:00]新歌", audioSourceKind: "bilibili", hasLiveTimeline: url.endsWith("source=bilibili"),
    });
  });
  vi.stubGlobal("fetch", fetch);
  setFmApiBase("https://fixture/fm/api");
  const state = createLyricsState(() => true);
  const stop = state.startFmLyrics();
  playQueue([track("old")]);
  await nextTick();
  playQueue([{ ...track("new"), biliBvid: "BV1" }]);
  await flush();
  expect(state.mode.value).toBe("reference");
  expect(state.syncSource.value?.label).toBe("B 站");
  choosePlaybackSource(state.syncSource.value!.target);
  delayed.resolve(Response.json({ lrcText: "旧歌" }));
  await flush();
  expect(state.mode.value).toBe("synced");
  expect(state.parsed.value.lines[0].text).toBe("新歌");
  stop();
});
