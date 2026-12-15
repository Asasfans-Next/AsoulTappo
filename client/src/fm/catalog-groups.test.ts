import { expect, test } from "vitest";
import type { PerformanceDTO, SongsSessionDTO } from "./asfm";
import { canGroupBySession, groupByDay, groupBySession, sameMembers, sessionHeadMembers } from "./catalog-groups";
import { DEFAULT_SONGS_FILTER } from "./songs-state";

function perf(id: string, sessionId: string | null, members: string[] = ["嘉然"], date = "2026-11-28") {
  return { id, sessionId, members, date } as unknown as PerformanceDTO;
}

function session(id: string, date = "2026-11-28") {
  return { id, date, title: id, members: ["嘉然"] } as unknown as SongsSessionDTO;
}

test("按场次分组：相邻同一场合成一组，相邻的没有场次的演唱合成一组，组键是第一首的编号", () => {
  const sessions = new Map([["s1", session("s1")], ["s2", session("s2")]]);
  const groups = groupBySession([
    perf("a", "s1"), perf("b", "s1"), perf("c", "s2"), perf("d", null), perf("e", null), perf("f", "s1"),
  ], sessions);
  expect(groups.map((group) => [group.kind, group.key, group.items.map(({ id }) => id)])).toEqual([
    ["session", "a", ["a", "b"]],
    ["session", "c", ["c"]],
    ["loose", "d", ["d", "e"]],
    ["session", "f", ["f"]],
  ]);
});

test("翻页接上的同一场接进上一页最后那组，前面的组键不变", () => {
  const sessions = new Map([["s1", session("s1")], ["s2", session("s2")]]);
  const firstPage = [perf("a", "s2"), perf("b", "s1"), perf("c", "s1")];
  const before = groupBySession(firstPage, sessions);
  const after = groupBySession([...firstPage, perf("d", "s1"), perf("e", null)], sessions);
  expect(before.map(({ key }) => key)).toEqual(["a", "b"]);
  expect(after.map(({ key, items }) => [key, items.length])).toEqual([["a", 1], ["b", 3], ["e", 1]]);
});

test("场次摘要缺失时直接报错", () => {
  expect(() => groupBySession([perf("a", "s9")], new Map())).toThrow("s9");
});

test("按日期分组：相邻同一天合成一组，日期由调用方给出", () => {
  const items = [perf("a", "s1", [], "2026-11-28"), perf("b", "s1", [], "2026-11-27"), perf("c", null, [], "2026-11-27"), perf("d", null, [], "")];
  expect(groupByDay(items, (item) => item.date).map(({ day, items: rows }) => [day, rows.map(({ id }) => id)])).toEqual([
    ["2026-11-28", ["a"]],
    ["2026-11-27", ["b", "c"]],
    ["", ["d"]],
  ]);
  expect(groupByDay(items, () => "2026-11-28")).toHaveLength(1);
});

test("组头成员：各行成员不一致且有一组过半时写这组，否则写整场成员", () => {
  const birthday = [...Array.from({ length: 10 }, () => ({ members: ["心宜"] })), { members: ["思诺", "心宜"] }];
  expect(sessionHeadMembers(birthday, ["心宜", "思诺"])).toEqual(["心宜"]);

  expect(sessionHeadMembers([{ members: ["嘉然"] }, { members: ["贝拉"] }], ["嘉然", "贝拉"])).toEqual(["嘉然", "贝拉"]);

  expect(sessionHeadMembers([{ members: ["贝拉"] }, { members: ["贝拉"] }], ["嘉然", "贝拉", "乃琳"])).toEqual(["嘉然", "贝拉", "乃琳"]);

  expect(sessionHeadMembers([{ members: ["嘉然", "贝拉"] }, { members: ["贝拉", "嘉然"] }, { members: ["乃琳"] }], ["乃琳"]))
    .toEqual(["嘉然", "贝拉"]);
  expect(sameMembers(["思诺", "心宜"], ["心宜", "思诺"])).toBe(true);
  expect(sameMembers(["心宜"], ["心宜", "思诺"])).toBe(false);
});

test("只有最新排序、没有搜索词、没有按歌曲属性筛选时才能按场次看", () => {
  expect(canGroupBySession(DEFAULT_SONGS_FILTER)).toBe(true);
  expect(canGroupBySession({ ...DEFAULT_SONGS_FILTER, members: ["嘉然"], year: 2024, hideGraduated: true })).toBe(true);
  expect(canGroupBySession({ ...DEFAULT_SONGS_FILTER, sort: "hot" })).toBe(false);
  expect(canGroupBySession({ ...DEFAULT_SONGS_FILTER, q: "小情歌" })).toBe(false);
  expect(canGroupBySession({ ...DEFAULT_SONGS_FILTER, mood: "治愈温暖" })).toBe(false);
  expect(canGroupBySession({ ...DEFAULT_SONGS_FILTER, genre: "流行" })).toBe(false);
  expect(canGroupBySession({ ...DEFAULT_SONGS_FILTER, singing: "chorus" })).toBe(false);
  expect(canGroupBySession({ ...DEFAULT_SONGS_FILTER, hasLyricsOnly: true })).toBe(false);
});
