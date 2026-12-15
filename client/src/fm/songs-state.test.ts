import { expect, test } from "vitest";
import {
  DEFAULT_SONGS_FILTER,
  limitSongQuery,
  parseSongsSearchParams,
  serializeSongsSearchParams,
  songsFacetsKey,
  songYears,
  toSongsFacetsQueryParams,
  toSongsQueryParams,
  type SongsFilterState,
} from "./songs-state";

test("筛选条件和地址栏参数互相转换后不变", () => {
  const params = new URLSearchParams(
    "q=小情歌&scope=title&members=嘉然,贝拉&memberMode=all&year=2024&language=国语&chorusOnly=true" +
      "&versionType=live_replay&hasLyricsOnly=true&studioOnly=true&playableOnly=true&hasBiliOnly=true" +
      "&genre=流行&mood=治愈温暖&includeGraduated=false&source=netease_studio&sort=hot",
  );
  const state = parseSongsSearchParams(params);
  expect(state.singing).toBe("chorus");
  expect(state.versionType).toBe("live_replay");
  expect(state.hideGraduated).toBe(true);
  expect(state.sort).toBe("hot");
  expect(parseSongsSearchParams(serializeSongsSearchParams(state))).toEqual(state);
});

test("独唱和合唱同时带上时按不限处理；不认识的取值回到默认", () => {
  const state = parseSongsSearchParams(new URLSearchParams("soloOnly=true&chorusOnly=true&sort=random&versionType=demo&scope=x"));
  expect(state.singing).toBe("any");
  expect(state.sort).toBe("newest");
  expect(state.versionType).toBeNull();
  expect(state.scope).toBe("all");
});

test("转成接口参数：没有搜索词时不带搜索范围，只有一位成员时不带成员模式", () => {
  const query = toSongsQueryParams({ ...DEFAULT_SONGS_FILTER, scope: "artist", members: ["乃琳"], memberMode: "all", singing: "solo" });
  expect(query.scope).toBeUndefined();
  expect(query.memberMode).toBeUndefined();
  expect(query.soloOnly).toBe(true);
  expect(query.chorusOnly).toBeUndefined();
  expect(query.includeGraduated).toBeUndefined();
  expect(toSongsQueryParams({ ...DEFAULT_SONGS_FILTER, q: "花", scope: "artist" }).scope).toBe("artist");
});

test("搜索词按接口上限截断：只留前 16 个词、200 个字符，词间空白原样保留", () => {
  const words = Array.from({ length: 17 }, (_, index) => String.fromCharCode(97 + index));
  expect(limitSongQuery(` ${words.join(" ")} `)).toBe(words.slice(0, 16).join(" "));
  expect(limitSongQuery("小情歌  嘉然")).toBe("小情歌  嘉然");
  expect([...limitSongQuery("😀".repeat(201))]).toHaveLength(200);
  expect(limitSongQuery("   ")).toBe("");
  expect(toSongsQueryParams({ ...DEFAULT_SONGS_FILTER, q: words.join(" ") }).q?.split(" ")).toHaveLength(16);
});

test("地址栏里的搜索词按字符截断，不会把表情切成两半", () => {
  const fromUrl = (q: string) => toSongsQueryParams(parseSongsSearchParams(new URLSearchParams({ q }))).q;
  expect(fromUrl(`${"a".repeat(199)}😀`)).toBe(`${"a".repeat(199)}😀`);
  expect(fromUrl("😀".repeat(201))).toBe("😀".repeat(200));
});

test("曲风、情绪和来源随查询发送，搜索范围在未输入关键词时也保留在地址中", () => {
  const state = parseSongsSearchParams(new URLSearchParams("scope=stream&genre=民谣&mood=伤感催泪&source=netease_radio"));
  expect(serializeSongsSearchParams(state).get("scope")).toBe("stream");
  expect(toSongsQueryParams(state)).toMatchObject({
    genre: "民谣", mood: "伤感催泪", source: "netease_radio",
  });
});

test("分面计数的条件和列表请求相同，不带排序和分页", () => {
  const state: SongsFilterState = { ...DEFAULT_SONGS_FILTER, mood: "治愈温暖", members: ["嘉然"], playableOnly: true, sort: "hot" };
  const facets = toSongsFacetsQueryParams(state);
  const { sort, limit, cursor, ...filters } = toSongsQueryParams(state, { limit: 30, cursor: "c" });
  expect([sort, limit, cursor]).toEqual(["hot", 30, "c"]);
  expect(facets).toEqual(filters);
  expect("sort" in facets).toBe(false);
});

test("分面条件键：只改排序、没有搜索词时只改搜索范围都不变，改筛选条件或带搜索词时改范围会变", () => {
  const base: SongsFilterState = { ...DEFAULT_SONGS_FILTER, mood: "治愈温暖" };
  const key = songsFacetsKey(base);
  expect(songsFacetsKey({ ...base, sort: "hot" })).toBe(key);
  expect(songsFacetsKey({ ...base, scope: "title" })).toBe(key);
  expect(songsFacetsKey({ ...base, mood: "伤感催泪" })).not.toBe(key);
  expect(songsFacetsKey({ ...base, playableOnly: true })).not.toBe(key);
  const searched = { ...base, q: "星" };
  expect(songsFacetsKey(searched)).not.toBe(key);
  expect(songsFacetsKey({ ...searched, scope: "title" })).not.toBe(songsFacetsKey(searched));
  expect(songsFacetsKey({ ...searched, sort: "oldest" })).toBe(songsFacetsKey(searched));
});

test("年份筛选的全部取值从当前年份排到 2020 年", () => {
  expect(songYears(2026)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020]);
  expect(songYears(2027)[0]).toBe(2027);
});
