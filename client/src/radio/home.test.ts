import { afterEach, expect, test, vi } from "vitest";
import { effectScope } from "vue";
import * as api from "../fm/api";
import type { PerformanceDTO, PlaylistSummaryDTO, ReplayAnchorDTO, SongPicksResponse, WorkSummaryDTO } from "../fm/asfm";
import { deferred } from "../fm/test-helpers";
import { firstReplayTrackIndex, groupTodayBySession, homeListGroups, OFFICIAL_PLAYLIST_ID } from "./home-lists";
import { FEATURED, PICK_LIMIT, pickPreset, pickQuery, pickTitle, usePicks, type HomePick } from "./picks";

const genre: HomePick = { kind: "genre", value: "古风" };
const mood: HomePick = { kind: "mood", value: "治愈温暖" };
const track = (id: string, patch: Partial<PerformanceDTO> = {}) => ({
  id, title: id, workId: "w-" + id, sessionId: null, date: "2025-01-02", year: 2025, members: ["嘉然"], ...patch,
} as PerformanceDTO);
function batch(id: string, size = PICK_LIMIT): SongPicksResponse {
  return { date: "2026-01-02", batch: 0, sessions: {}, items: Array.from({ length: size }, (_, i) => track(id + i)) };
}
afterEach(() => {
  vi.restoreAllMocks();
  api.setFmApiBase(null);
});

test("精选、情绪和曲风使用独立的请求条件和曲库预设", () => {
  expect([FEATURED, genre, mood].map(pickTitle)).toEqual(["精选", "古风", "情绪 · 治愈温暖"]);
  expect(pickQuery(FEATURED, 0)).toEqual({ batch: 0, limit: 12 });
  expect(pickQuery(genre, 2)).toEqual({ batch: 2, limit: 12, genre: "古风" });
  expect(pickQuery(mood, 3)).toEqual({ batch: 3, limit: 12, mood: "治愈温暖" });
  expect([FEATURED, genre, mood].map(pickPreset)).toEqual([
    { playable: true, sort: "hot" }, { playable: true, genre: "古风" }, { playable: true, mood: "治愈温暖" },
  ]);
});

test("换批失败重试同一批，切回用缓存，短批次停止换批", async () => {
  const fetch = vi.spyOn(api, "fetchSongPicks").mockResolvedValueOnce(batch("f")).mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(batch("b")).mockResolvedValueOnce(batch("g", 11)).mockResolvedValueOnce(batch("c"));
  const scope = effectScope();
  const picks = scope.run(usePicks)!;
  await picks.choose(FEATURED);
  await picks.shuffle();
  expect(picks.status.value).toBe("failed");
  await picks.retry();
  expect(picks.status.value).toBe("ready");
  await picks.choose(genre);
  await picks.shuffle();
  await picks.choose(FEATURED);
  expect(picks.items.value[0].id).toBe("b0");
  await picks.shuffle();
  expect(fetch.mock.calls.map(([params]) => params?.batch)).toEqual([0, 1, 1, 0, 2]);
  scope.stop();
});

test("切换到缓存的一组后丢弃迟到的请求", async () => {
  const held = deferred<SongPicksResponse>();
  const fetch = vi.spyOn(api, "fetchSongPicks").mockResolvedValueOnce(batch("f")).mockReturnValueOnce(held.promise);
  const scope = effectScope();
  const picks = scope.run(usePicks)!;
  await picks.choose(FEATURED);
  const old = picks.choose(mood);
  await picks.choose(FEATURED);
  expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true);
  held.resolve(batch("m"));
  await old;
  expect(picks.items.value[0].id).toBe("f0");
  scope.stop();
});

test("那年今天按年份倒序合并场次和同日投稿，保留完整队列及成员顺序", () => {
  api.setFmApiBase("https://fixture/fm/api");
  const older = track("older", { sessionId: "old", year: 2021, coverUrl: "older.jpg" });
  const items = [
    older, track("a", { sessionId: "s", replayTitle: "【直播回放】歌会 2025年1月2日" }),
    track("b", { sessionId: "s", members: ["贝拉", "嘉然"] }), track("c"), track("d"),
    track("e", { sessionId: "s" }), track("f", { sessionId: "s" }),
  ];
  const days = groupTodayBySession(items, { s: "frame" });
  expect(days.map((day) => day.title)).toEqual(["歌会", "当天的投稿", "这一天的直播"]);
  expect(days[0].items.map((item) => item.id)).toEqual(["a", "b", "e", "f"]);
  expect(days[0].members).toEqual(["嘉然", "贝拉"]);
  expect(days[0].cover).toBe(api.fmFrameUrl("frame"));
  expect(days[1].detail).toEqual({ kind: "work", id: "w-c" });
  expect(days[1].items.length).toBe(2);
  expect(days[2].cover).toBe("older.jpg");
  expect(items[0]).toBe(older);
});

test("场次队列从首个健康且有效的录播定位开始，没有定位时从首曲开始", () => {
  const anchor = { targetBvid: "BV1", targetKind: "official_replay", targetStartMs: 0, targetEndMs: 5000 } as ReplayAnchorDTO;
  const tracks = [
    track("a", { audioHealthMask: 1, replayAnchors: [anchor] }),
    track("b", { replayAnchors: [{ ...anchor, targetEndMs: 0 }] }),
    track("c", { replayAnchors: [{ ...anchor, targetKind: "bili_clip" }] }),
  ];
  expect(firstReplayTrackIndex(tracks)).toBe(0);
  expect(firstReplayTrackIndex([...tracks, track("d", { replayAnchors: [anchor] })])).toBe(3);
});

test("歌单分类保留接口顺序，去掉曲风和情绪，按卡片类型跳转", () => {
  const list = (id: string, category: string) => ({ id, title: id, category, songCount: 3 } as PlaylistSummaryDTO);
  const official = { ...list(OFFICIAL_PLAYLIST_ID, "典藏专题"), items: [track("a"), track("b", { sessionId: "s" })] };
  const groups = homeListGroups({
    official, works: [{ id: "w", canonicalTitle: "作品", performanceCount: 5 } as WorkSummaryDTO],
    playlists: [list("1", "成员声线"), list("2", "曲风专区"), list("3", "年度编年史"), list("4", "情绪电台"), list("5", "成员声线")],
  });
  expect(groups.map(({ label }) => label)).toEqual(["官方曲目", "唱得最多", "成员声线", "年度编年史"]);
  expect(groups[0].cards.map(({ detail }) => detail)).toEqual([{ kind: "work", id: "w-a" }, { kind: "session", id: "s" }]);
  expect(groups[1].cards[0].detail).toEqual({ kind: "work", id: "w" });
  expect(groups[2].cards.map(({ detail }) => detail)).toEqual([{ kind: "playlist", id: "1" }, { kind: "playlist", id: "5" }]);
  expect(homeListGroups({ official: null, works: [], playlists: [] })).toEqual([]);
});
