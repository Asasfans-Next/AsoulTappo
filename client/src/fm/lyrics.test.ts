import { expect, test } from "vitest";
import type { AudioPlaybackTarget } from "./player-store";
import type { AudioSourceKind, LyricsResponseDTO } from "./asfm";

import {
  canSyncLyricsSource,
  convertAudioSourceTime,
  formatLyricSource,
  findMatchingLyricLine,
  replayLyricTimeSec,
  lyricPlaybackTimeSec,
  lyricsToSrt,
  parseLrc,
  pickLyricsSyncSource,
  selectSyncAudioSource,
} from "./lyrics";

test("按偏好顺序挑能让歌词滚动的音源：精修版对不上时选直播音源，都对不上时返回 null", () => {
  const live: LyricsResponseDTO = {
    performanceId: "p",
    workId: "w",
    lrcText: "[00:01.00]第一句\n[00:02.00]第二句",
    source: "mms_fa",
    audioSourceKind: "bilibili",
    hasLiveTimeline: true,
    sourceOffsets: { bilibili: 0, netease: 1.5 },
  };
  const studio: LyricsResponseDTO = { ...live, audioSourceKind: "netease_studio", hasLiveTimeline: false, sourceOffsets: {} };
  const order: AudioSourceKind[] = ["netease_studio", "netease", "bilibili"];
  expect(
    pickLyricsSyncSource(
      [
        { source: "netease_studio", lyrics: studio },
        { source: "netease", lyrics: live },
        { source: "bilibili", lyrics: live },
      ],
      order,
    ),
  ).toBe("netease");
  expect(
    pickLyricsSyncSource(
      [
        { source: "netease_studio", lyrics: studio },
        { source: "bilibili", lyrics: null },
      ],
      order,
    ),
  ).toBeNull();
  const plain = { ...live, lrcText: "没有时间戳的歌词" };
  expect(pickLyricsSyncSource([{ source: "bilibili", lyrics: plain }], order)).toBeNull();
});

test("QQ 参考歌词显示 QQ 音乐来源", () => {
  expect(formatLyricSource("qq_music")).toBe("QQ 音乐");
  expect(formatLyricSource("netease")).toBe("网易云");
});

test("同步歌词导出 SRT：叠加音源偏移，每句截到下一句起点，最长 8 秒", () => {
  const { lines } = parseLrc("[00:01.00]第一句\n[00:03.50]第二句\n[01:10.00]间奏后\n");
  expect(lyricsToSrt(lines, 2)).toBe(
    "1\n00:00:03,000 --> 00:00:05,500\n第一句\n\n" +
      "2\n00:00:05,500 --> 00:00:13,500\n第二句\n\n" +
      "3\n00:01:12,000 --> 00:01:20,000\n间奏后\n",
  );
  expect(lyricsToSrt(parseLrc("纯文本").lines)).toBe("");
});

test("相邻字幕间隔不足 0.5 秒时截到下一句起点", () => {
  const { lines } = parseLrc("[00:01.00]第一句\n[00:01.20]第二句\n[00:01.35]第三句");
  expect(lyricsToSrt(lines)).toBe(
    "1\n00:00:01,000 --> 00:00:01,200\n第一句\n\n" +
      "2\n00:00:01,200 --> 00:00:01,350\n第二句\n\n" +
      "3\n00:00:01,350 --> 00:00:09,350\n第三句\n",
  );
});

function timeline(overrides: Partial<LyricsResponseDTO> = {}): LyricsResponseDTO {
  return {
    performanceId: "p1",
    workId: "w1",
    source: "vtb_studio",
    lrcText: "[00:01.00]第一句",
    hasLiveTimeline: true,
    audioSourceKind: "bilibili",
    ...overrides,
  };
}

test("精修版不能同步时选用有现场轴的 B 站音源", () => {
  const current = timeline({ hasLiveTimeline: false });
  const candidate = { source: "bilibili" as const, lyrics: timeline() };
  expect(selectSyncAudioSource("netease_studio", canSyncLyricsSource(current, "netease_studio"), [candidate]))
    .toBe(candidate);
});

test("当前音源按有限偏移同步时不提供切换目标", () => {
  const lyrics = timeline({ sourceOffsets: { netease_studio: -0.5 } });
  const candidate = { source: "bilibili" as const, lyrics };
  const currentCanSync = canSyncLyricsSource(lyrics, "netease_studio");
  expect(currentCanSync).toBe(true);
  expect(selectSyncAudioSource("netease_studio", currentCanSync, [candidate])).toBeNull();
});

test("参考歌词、纯文本和非有限偏移不构成同步目标", () => {
  const candidates: Parameters<typeof selectSyncAudioSource>[2] = [
    { source: "bilibili", lyrics: timeline({ hasLiveTimeline: false }) },
    { source: "bilibili", lyrics: timeline({ lrcText: "纯文本歌词" }) },
    { source: "netease", lyrics: timeline({ sourceOffsets: { netease: Infinity } }) },
  ];
  expect(selectSyncAudioSource("netease_studio", false, candidates)).toBeNull();
});

test("优先选择校对音源，其次选择零偏移音源，偏移同级时按播放器顺序", () => {
  const lyrics = timeline({ sourceOffsets: { netease_studio: 1, netease: 0, bilibili: 2 } });
  const studio = { source: "netease_studio" as const, lyrics };
  const netease = { source: "netease" as const, lyrics };
  const bili = { source: "bilibili" as const, lyrics };
  expect(selectSyncAudioSource(null, false, [studio, netease, bili])).toBe(bili);
  expect(selectSyncAudioSource(null, false, [studio, netease])).toBe(netease);

  const withOffset = (source: AudioSourceKind) => ({
    source,
    lyrics: timeline({ sourceOffsets: { netease_studio: 1, netease: 2 } }),
  });
  const first = withOffset("netease");
  expect(selectSyncAudioSource("bilibili", false, [first, withOffset("netease_studio")])).toBe(first);
});

test("切源位置扣除旧偏移并加上新偏移，未知偏移按零计算", () => {
  expect(convertAudioSourceTime(32, "netease", "bilibili", { netease: 2, bilibili: -0.5 })).toBe(29.5);
  expect(convertAudioSourceTime(32, "netease_studio", "bilibili", { bilibili: 1.5 })).toBe(33.5);
  expect(convertAudioSourceTime(32, "netease_studio", "bilibili", { netease_studio: 1, bilibili: NaN })).toBe(31);
});

test("录播定位同时应用音源偏移和源区间起点，未标音源时只同步通用时间轴", () => {
  const lyrics: LyricsResponseDTO = {
    performanceId: "p", workId: "w", lrcText: null, source: "dtw",
    hasLiveTimeline: true, audioSourceKind: "netease", sourceOffsets: { netease: 1.25 },
  };
  const anchor = { sourceKind: "netease" as const, sourceStartMs: 4_250, targetStartMs: 6_491_152 };
  expect(replayLyricTimeSec(12, anchor, lyrics)).toBeCloseTo(6500.152, 6);
  expect(replayLyricTimeSec(12, { ...anchor, sourceKind: null }, lyrics)).toBeNull();
  expect(replayLyricTimeSec(12, { ...anchor, sourceKind: null }, { ...lyrics, audioSourceKind: "any" }))
    .toBeCloseTo(6498.902, 6);
  expect(replayLyricTimeSec(12, anchor, { ...lyrics, hasLiveTimeline: false })).toBeNull();
});

test("多段录播的歌词跳转按已播放的片段总时长拼接", () => {
  const anchor = {
    targetKind: "official_replay" as const, targetBvid: "BVReplay", targetPage: 1,
    targetCid: 1, seq: 0, sourceKind: "netease" as const, sourceStartMs: 2_000,
    sourceEndMs: 12_000, targetStartMs: 100_000, targetEndMs: 110_000, confidence: 1, method: "fixture",
  };
  const target: AudioPlaybackTarget = {
    kind: "bilibili", targetKey: "first", bvid: "BVReplay", page: 1, startSec: 100, endSec: 110,
    segments: [
      { anchor, targetKey: "first", bvid: "BVReplay", page: 1, startSec: 100, endSec: 110 },
      { anchor: { ...anchor, sourceStartMs: 14_000, sourceEndMs: 24_000, targetStartMs: 30_000, targetEndMs: 40_000 },
        targetKey: "second", bvid: "BVReplay", page: 2, startSec: 30, endSec: 40 },
    ],
  };
  const lyrics: LyricsResponseDTO = {
    performanceId: "p", workId: "w", lrcText: null, source: "dtw", hasLiveTimeline: true, audioSourceKind: "netease",
  };
  expect(lyricPlaybackTimeSec(4, target, lyrics)).toBe(2);
  expect(lyricPlaybackTimeSec(16, target, lyrics)).toBe(12);
  expect(lyricPlaybackTimeSec(13, target, lyrics)).toBeNull();
});

test("换版本按副歌出现次数对应，忽略标点和空白", () => {
  const lines = parseLrc("[00:10]也没有见过有人，在深夜放烟火！\n[01:00]晚星\n[02:00]也没有见过有人 在深夜放烟火").lines;
  const candidate = parseLrc("[00:15]也没有见过有人 在深夜放烟火\n[01:10]晚星\n[01:53]也没有见过有人、在深夜放烟火。").lines;
  expect(findMatchingLyricLine(lines, 0, candidate)?.timeSec).toBe(15);
  expect(findMatchingLyricLine(lines, 2, candidate)?.timeSec).toBe(113);
  expect(findMatchingLyricLine(lines, 2, candidate.slice(0, 2))).toBeNull();
  expect(findMatchingLyricLine(lines, 1, candidate.slice(0, 1))).toBeNull();
});

test("逐字时间只绑定排序后原文相同的行，切换片段保持行内偏移", () => {
  const { lines } = parseLrc("[offset:-120]\n[00:03.00][00:01.00]你好\n[00:02]别句", {
    0: { method: "mms", words: [["你", 30, 170], ["好", 260, 520]] },
    1: { method: "krc", words: [["错误", 0, 300]] },
  });
  expect(lines[0]?.timeSec).toBeCloseTo(.88);
  expect(lines[0]?.words?.[1]).toEqual(["好", 260, 520]);
  expect(lines[1]?.words).toBeUndefined();
  expect(lines[2]?.words).toBeUndefined();
});
