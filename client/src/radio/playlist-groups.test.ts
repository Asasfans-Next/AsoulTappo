import { expect, it } from "vitest";
import type { PlaylistSummaryDTO } from "../fm/asfm";
import { groupPlaylists, playlistDuration, searchPlaylists } from "./playlist-groups";

function playlist(title: string, category: string, description = ""): PlaylistSummaryDTO {
  return { id: title, title, category, description, coverUrl: null, songCount: 10, totalDurationMs: 0 };
}
const summer = playlist("夏日", "典藏专题", "旅行 BGM");
const duo = playlist("Duet", "黄金搭档");
const winter = playlist("冬天", "典藏专题");
const items = [summer, duo, winter];

it("keeps the order of categories and playlists as first returned", () => {
  expect(groupPlaylists(items)).toEqual([
    { category: "典藏专题", items: [summer, winter] }, { category: "黄金搭档", items: [duo] },
  ]);
  expect(groupPlaylists([])).toEqual([]);
});

it("searches title, description and category with case and surrounding spaces ignored", () => {
  expect(searchPlaylists(items, "  ")).toBe(items);
  expect(searchPlaylists(items, "duET")).toEqual([duo]);
  expect(searchPlaylists(items, " bgm ")).toEqual([summer]);
  expect(searchPlaylists(items, "典藏")).toEqual([summer, winter]);
  expect(searchPlaylists(items, "雨天")).toEqual([]);
});

it.each([
  [0, "0 分钟"], [1, "不足 1 分钟"], [59_999, "不足 1 分钟"], [60_000, "1 分钟"], [90_000, "2 分钟"],
  [3_599_999, "59 分钟"], [3_600_000, "1 小时 0 分"], [3_720_000, "1 小时 2 分"], [7_199_999, "2 小时 0 分"],
])("formats %i ms as %s", (ms, text) => expect(playlistDuration(ms)).toBe(text));
