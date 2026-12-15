import { afterEach, expect, test, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import * as api from "../fm/api";
import type { PerformanceDTO, SongsFacetsResponse, SongsSearchResponse, SongsSessionDTO } from "../fm/asfm";
import { canGroupBySession } from "../fm/catalog-groups";
import { toSongsQueryParams } from "../fm/songs-state";
import { deferred } from "../fm/test-helpers";
import { countPanelFilters, genreOptions, moodOptions, PANEL_FILTER_DEFAULTS, panelChoices, presetFilters, toggleMember } from "./catalog-filters";
import { appendPage, catalogDays, catalogSessions, useCatalog } from "./catalog-page";
import { beijingYear, catalogDayLabel } from "./track-days";

const facets = {
  byGenre: { 其他: 50, 流行: 10, 古风: 30, 民谣: 10 }, byMood: { 伤感催泪: 20, 治愈温暖: 10 },
  byLanguage: { 英语: 2 }, byYear: [{ year: 2023, count: 5 }, { year: 2026, count: 6 }],
  byVersionType: { live_clip: 3 }, studioTotal: 0, lyricsTotal: 0, biliLinkedTotal: 1,
} as unknown as SongsFacetsResponse;
const track = (id: string, sessionId: string | null = null, date = "2026-01-02") =>
  ({ id, sessionId, date, members: ["乃琳"], versionType: "live_clip" } as PerformanceDTO);
const session = { id: "s", date: "2026-01-01", title: "【直播回放】歌会 2026年1月1日20点场", members: ["乃琳"], songCount: 3 } as SongsSessionDTO;
const page = (items: PerformanceDTO[], nextCursor: string | null = null): SongsSearchResponse =>
  ({ items, nextCursor, total: 5, sessions: { s: session } });

afterEach(() => { vi.restoreAllMocks(); });

test("预设使用完整的默认条件，搜索范围与曲风情绪映射到每页 50 条的请求", () => {
  const state = presetFilters({ q: "  你好 ", scope: "artist", mood: "元气甜美", genre: "流行", playable: true, sort: "hot" });
  expect(toSongsQueryParams(state)).toMatchObject({
    q: "你好", scope: "artist", genre: "流行", mood: "元气甜美", playableOnly: true, sort: "hot", limit: 50,
  });
  expect(canGroupBySession(state)).toBe(false);
  expect(presetFilters({ genre: "未收录" })).toEqual(presetFilters(null));
  expect(canGroupBySession(presetFilters(null))).toBe(true);
});

test("情绪和曲风按数量稳定排序，其他固定最后，没有计数时保留所有选项", () => {
  const genres = genreOptions(facets);
  expect(genres).toHaveLength(20);
  expect(genres.slice(0, 3).map((item) => item.value)).toEqual(["古风", "流行", "民谣"]);
  expect(genres.at(-1)).toEqual({ value: "其他", count: 50 });
  expect(moodOptions(facets)[0].value).toBe("伤感催泪");
  expect(moodOptions(facets).at(-1)?.count).toBe(0);
  expect(moodOptions().every((item) => item.count === undefined)).toBe(true);
});

test("成员按固定顺序多选，同时参与只在至少两人时计入，清除面板保留工具栏条件", () => {
  const f = presetFilters({ playable: true, genre: "古风", sort: "duration" });
  f.members = toggleMember(["乃琳"], "嘉然");
  expect(f.members).toEqual(["嘉然", "乃琳"]);
  f.memberMode = "all";
  f.singing = "chorus";
  f.hideGraduated = true;
  f.hasLyricsOnly = true;
  expect(countPanelFilters(f)).toBe(4);
  expect(toSongsQueryParams(f)).toMatchObject({ memberMode: "all", chorusOnly: true, includeGraduated: false });
  const singing = () => panelChoices(f, undefined, 2026).find(({ label }) => label === "演唱")!.options;
  expect(singing().map(({ label }) => label)).toContain("选中的成员同时参与");
  f.members = toggleMember(f.members, "嘉然");
  expect(countPanelFilters(f)).toBe(3);
  expect(toSongsQueryParams(f).memberMode).toBeUndefined();
  expect(singing().map(({ label }) => label)).not.toContain("选中的成员同时参与");
  Object.assign(f, PANEL_FILTER_DEFAULTS);
  expect(countPanelFilters(f)).toBe(0);
  expect(f).toMatchObject({ members: ["乃琳"], playableOnly: true, genre: "古风", sort: "duration" });
});

test("筛选面板保留无匹配的选中项，点亮的筛选片可再次取消", () => {
  const f = presetFilters(null);
  f.year = 2021;
  f.language = "国语";
  f.studioOnly = true;
  const groups = panelChoices(f, facets, 2026);
  expect(groups.map(({ options }) => options.map(({ label }) => label))).toEqual([
    ["2021", "2026", "2023"], ["国语", "英语"], ["独唱", "合唱", "不含毕业成员"], ["直播切片"], ["录音室版", "有视频"],
  ]);
  for (const { options } of groups) for (const choice of options) if (choice.selected) Object.assign(f, choice.patch);
  expect(countPanelFilters(f)).toBe(0);
});

test("跨页合并场次并去重，最新用开播日期、最早用演唱日期，热度时长平铺", () => {
  const a = track("a", "s", "2026-01-01"), b = track("b", "s"), c = track("c", "s");
  const first = page([a, b], "next");
  const next = { ...page([b, c, track("d")]), sessions: {} };
  const combined = appendPage(first, next);
  expect(catalogSessions(first)[0].count).toBe("2 / 3 首");
  const sessions = catalogSessions(combined);
  expect(sessions[0]).toMatchObject({ title: "歌会", count: "3 首", when: "2026-01-01 20:00", items: [a, b, c] });
  expect(sessions[1]).toMatchObject({ title: "直播切片", session: null });
  expect(catalogDays(combined, "newest", 2026).map(({ items }) => items.length)).toEqual([3, 1]);
  expect(catalogDays(combined, "oldest", 2026).map(({ items }) => items.length)).toEqual([1, 3]);
  for (const sort of ["hot", "duration"] as const) expect(catalogDays(combined, sort, 2026)[0].label).toBeNull();
});

test("曲库日期按北京时间跨年，空日期单列", () => {
  const year = beijingYear(Date.parse("2025-12-31T16:00:00Z"));
  expect(catalogDayLabel("2025-12-31", year)).toBe("2025年12月31日 周三");
  expect(catalogDayLabel("2026-01-01", year)).toBe("1月1日 周四");
  expect(catalogDayLabel("", year)).toBe("没有日期");
});

test("筛选替换翻页中的请求，迟到的页和计数都不覆盖新结果", async () => {
  const more = deferred<SongsSearchResponse>();
  const oldCounts = deferred<SongsFacetsResponse>();
  const songs = vi.spyOn(api, "fetchSongs").mockResolvedValueOnce(page([track("a")], "next"))
    .mockReturnValueOnce(more.promise).mockResolvedValue(page([track("b")]));
  const counts = vi.spyOn(api, "fetchSongFacets").mockReturnValueOnce(oldCounts.promise).mockResolvedValue(facets);
  const scope = effectScope();
  const f = ref(presetFilters(null));
  const catalog = scope.run(() => useCatalog(f))!;
  await nextTick();
  const pending = catalog.loadMore();
  void catalog.loadMore();
  expect(songs).toHaveBeenCalledTimes(2);
  expect(songs.mock.calls[1][0]).toMatchObject({ cursor: "next", limit: 50 });
  f.value.genre = "古风";
  await nextTick();
  expect(songs.mock.calls[1][1]?.signal?.aborted).toBe(true);
  expect(counts.mock.calls[0][1]?.signal?.aborted).toBe(true);
  more.resolve(page([track("old")]));
  oldCounts.resolve({ ...facets, total: 999 });
  await pending;
  expect(catalog.page.value?.items.map(({ id }) => id)).toEqual(["b"]);
  expect(catalog.facets.value).toEqual(facets);
  f.value.sort = "hot";
  await nextTick();
  expect(counts).toHaveBeenCalledTimes(2);
  expect(songs).toHaveBeenCalledTimes(4);
  scope.stop();
});

test("首屏和翻页各自重试，翻页失败保留已加载队列", async () => {
  vi.spyOn(api, "fetchSongFacets").mockRejectedValue(new Error());
  vi.spyOn(api, "fetchSongs").mockRejectedValueOnce(new Error()).mockResolvedValueOnce(page([track("a")], "c"))
    .mockRejectedValueOnce(new Error()).mockResolvedValueOnce(page([track("b")]));
  const scope = effectScope();
  const catalog = scope.run(() => useCatalog(ref(presetFilters(null))))!;
  await nextTick();
  expect(catalog.phase.value).toBe("failed");
  await catalog.reload();
  await catalog.loadMore();
  expect(catalog.phase.value).toBe("moreFailed");
  expect(catalog.page.value?.items[0].id).toBe("a");
  await catalog.loadMore();
  expect(catalog.phase.value).toBe("ready");
  expect(catalog.page.value?.items).toHaveLength(2);
  scope.stop();
});
