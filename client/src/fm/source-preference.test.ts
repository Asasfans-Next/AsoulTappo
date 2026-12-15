import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setFmApiBase } from "./api";
import type { PerformanceDTO } from "./asfm";
import {
  baseSourceOrder, ensureLyricsSourceDecision, isSourceDecisionPending, lyricsSourceDecision,
  LYRICS_DECISION_TIMEOUT_MS, preferredSourceOrder,
} from "./source-preference";
import { resetSettings } from "./settings-store";
import { deferred } from "./test-helpers";

beforeEach(() => {
  vi.useFakeTimers();
  setFmApiBase("https://fixture/fm/api");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setFmApiBase(null);
  resetSettings();
});

test("精修、直播偏好和歌词预选的优先级", async () => {
  const available = baseSourceOrder("studio");
  expect(available).toEqual(["netease_studio", "netease", "bilibili"]);
  expect(baseSourceOrder("live")).toEqual(["netease", "bilibili", "netease_studio"]);
  const track = { id: "lyrics", hasLyrics: true } as PerformanceDTO;
  const fetch = vi.fn(async (url: string) => Response.json({
    lrcText: "[00:01]第一句", hasLiveTimeline: url.endsWith("source=bilibili"), audioSourceKind: "bilibili",
  }));
  vi.stubGlobal("fetch", fetch);
  ensureLyricsSourceDecision(track, available);
  ensureLyricsSourceDecision(track, available);
  expect(isSourceDecisionPending(track.id)).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(preferredSourceOrder(track.id)).toEqual(["bilibili", "netease_studio", "netease"]);
  expect(vi.getTimerCount()).toBe(0);
});

test("超过 2500 毫秒后按精修优先，迟到的歌词不再换源", async () => {
  const track = { id: "late", hasLyrics: true } as PerformanceDTO;
  const hold = deferred<void>();
  vi.stubGlobal("fetch", async () => {
    await hold.promise;
    return Response.json({ lrcText: "[00:01]歌词", hasLiveTimeline: true, audioSourceKind: "netease" });
  });
  ensureLyricsSourceDecision(track, baseSourceOrder("studio"));
  await vi.advanceTimersByTimeAsync(LYRICS_DECISION_TIMEOUT_MS);
  expect(lyricsSourceDecision(track.id)).toBe("none");
  hold.resolve();
  await vi.advanceTimersByTimeAsync(1);
  expect(preferredSourceOrder(track.id)).toEqual(baseSourceOrder("studio"));
});
