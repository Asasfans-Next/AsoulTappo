import { afterEach, expect, test, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import * as api from "../fm/api";
import type { PerformanceDTO, PerformanceRemovalDTO, SongsLookupResponse } from "../fm/asfm";
import { deferred } from "../fm/test-helpers";
import { orderedFavoriteTracks, playableFavorites } from "./favorite-tracks";
import { useRecentLookup } from "./recent-lookup";
import { recentDays } from "./track-days";

const track = (id: string, date = "2026-12-01", playable = true) =>
  ({ id, date, neteaseSongId: playable ? id : null } as PerformanceDTO);
const recent = (performanceId: string, playedAt: number) => ({ performanceId, playedAt });

afterEach(() => { vi.restoreAllMocks(); });

test("收藏排序保留已删除行和同日顺序，播放队列按显示顺序只留能播的曲目", () => {
  const a = track("a"), b = track("b", "2026-12-12"), c = track("c", "2026-12-12"), d = track("d", "2026-12-10", false);
  const deleted = { id: "gone", date: "2026-12-03", reasonCode: "manual" } as PerformanceRemovalDTO;
  const items = [a, deleted, b, c, d];
  expect(orderedFavoriteTracks(items, "added", false)).toEqual([d, c, b, deleted, a]);
  expect(orderedFavoriteTracks(items, "added", true)).toEqual([a, deleted, b, c, d]);
  expect(orderedFavoriteTracks(items, "date", false)).toEqual([a, deleted, d, b, c]);
  const sorted = orderedFavoriteTracks(items, "date", true);
  expect(sorted).toEqual([b, c, d, deleted, a]);
  expect(playableFavorites(sorted)).toEqual([b, c, a]);
  expect(items[0]).toBe(a);
});

test("最近播放按北京时间逐日分组，跨月和跨年保留各自的日期", () => {
  const now = Date.parse("2026-01-01T16:00:00Z");
  const dates = [now, now - 1, now - 3600, Date.parse("2025-12-31T15:00:00Z"), Date.parse("2025-11-01T12:00:00Z")];
  const tracks = dates.map((playedAt, i) => ({ track: track(String(i)), storedIds: [String(i)], playedAt }));
  expect(recentDays(tracks, now).map(({ label, items }) => [label, items.length])).toEqual([
    ["今天", 1], ["昨天", 2], ["12月31日", 1], ["11月1日", 1],
  ]);
});

test("最近播放合并改号，移除用全部旧编号，增加记录只补查新编号", async () => {
  const a = track("current");
  const lookup = vi.spyOn(api, "lookupSongs").mockResolvedValueOnce({ performances: { old: a, current: a }, removed: {} })
    .mockResolvedValueOnce({ performances: { b: track("b") }, removed: {} });
  const items = ref([recent("old", 3), recent("current", 2), recent("gone", 1)]);
  const scope = effectScope();
  const state = scope.run(() => useRecentLookup(items, ref(1)))!;
  await nextTick();
  expect(state.tracks.value).toEqual([{ track: a, playedAt: 3, storedIds: ["old", "current"] }]);
  expect(state.storedIds.value.get("current")).toEqual(["old", "current"]);
  items.value = [recent("b", 4), ...items.value];
  await nextTick();
  await nextTick();
  expect(lookup.mock.calls[1][0]).toEqual(["b"]);
  expect(state.tracks.value.map(({ track }) => track.id)).toEqual(["b", "current"]);
  scope.stop();
});

test("查询重试时切换账号，丢弃旧账号的结果", async () => {
  const hold = deferred<SongsLookupResponse>();
  const lookup = vi.spyOn(api, "lookupSongs").mockRejectedValueOnce(new Error()).mockReturnValueOnce(hold.promise)
    .mockResolvedValueOnce({ performances: { id: track("new") }, removed: {} });
  const epoch = ref(1);
  const scope = effectScope();
  const state = scope.run(() => useRecentLookup(ref([recent("id", 1)]), epoch))!;
  await nextTick();
  expect(state.failed.value).toBe(true);
  state.retry();
  await nextTick();
  expect(state.pending.value).toBe(true);
  epoch.value++;
  await nextTick();
  expect(lookup.mock.calls[1][1]?.signal?.aborted).toBe(true);
  hold.resolve({ performances: { id: track("old") }, removed: {} });
  await nextTick();
  expect(state.failed.value).toBe(false);
  expect(state.tracks.value[0].track.id).toBe("new");
  scope.stop();
});
