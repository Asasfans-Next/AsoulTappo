import { afterEach, expect, it } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { lyrics } from "../fm/lyrics-state";
import { deskLyricsNow } from "../radio/desk";
import { setPlayerState } from "../fm/player-store";
import { together } from "../radio/together";
import { settings } from "../stores/settings";
import LyricBubble from "./LyricBubble.vue";
import { lyricMenu, lyricShown } from "./lyricMenu";

const song = { id: "bili:BV1", title: "雪落下的声音", members: ["嘉然", "贝拉"], verificationState: "verified", durationMs: 200_000 };
const render = () => renderToString(createSSRApp({ render: () => h(LyricBubble, { shift: 0, below: false }) }));

afterEach(() => {
  lyrics.lyricsState.data = null;
  lyrics.lyricsState.status = "loading";
  lyricMenu.open = false;
  together.joined = false;
  settings.clickThrough = false;
  setPlayerState({ queue: [], currentIndex: -1, isPlaying: false });
});

it("shows the line only while it is sung, and stays open over a pause or a gap while there is a song", () => {
  const sung = { paused: false, playing: true, line: true, track: true };
  expect(lyricShown(sung, false)).toBe(true);
  expect(lyricShown({ ...sung, line: false }, false)).toBe(false);
  expect(lyricShown({ ...sung, playing: false }, false)).toBe(false);
  expect(lyricShown({ ...sung, playing: false, line: false }, true)).toBe(true);
  expect(lyricShown({ ...sung, track: false }, true)).toBe(false);
  // Another bubble on the pet's head closes it, open or not.
  expect(lyricShown({ ...sung, paused: true }, true)).toBe(false);
});

it("opens into the song and its keys, without skip keys while the room decides the order", async () => {
  setPlayerState({ queue: [song as never], currentIndex: 0, isPlaying: false });
  lyricMenu.open = true;
  const alone = await render();
  expect(alone).toContain("雪落下的声音");
  expect(alone).toContain("嘉然、贝拉");
  for (const key of ["上一首", "播放", "下一首", "桌面歌词", "打开电台", "关闭桌宠歌词"]) expect(alone).toContain(`aria-label="${key}"`);
  expect(alone).toContain('aria-expanded="true"');
  expect(alone).toContain('data-hit="keep"');

  together.joined = true;
  const room = await render();
  expect(room.match(/<button[^>]*class="line"[^>]*>(.*?)<\/button>/s)?.[1]).toContain("雪落下的声音");
  expect(room).not.toContain('aria-label="上一首"');
  expect(room).not.toContain('aria-label="下一首"');
  expect(room).toContain("一起听");
});

it("lets the mouse through with click-through on", async () => {
  setPlayerState({ queue: [song as never], currentIndex: 0, isPlaying: false });
  lyricMenu.open = true;
  settings.clickThrough = true;
  const html = await render();
  expect(html).toMatch(/class="passive bubble[ "]/);
  expect(html).not.toContain("data-hit");
  expect(html).toMatch(/<button[^>]*class="line"[^>]*disabled/);
});

it("把逐字数据传给独立窗口，气泡按同一行的播放位置填色", async () => {
  const track = { ...song, id: "123", neteaseSongId: "123" };
  setPlayerState({ queue: [track as never], currentIndex: 0, currentTimeSec: 1.25, isPlaying: true, isLoading: true });
  lyrics.lyricsState.data = {
    performanceId: track.id, workId: "w", source: "mms_fa", hasLiveTimeline: true, audioSourceKind: "netease",
    lrcText: "[00:01]风起", wordTimings: { 0: { method: "mms", words: [["风", 0, 500], ["起", 700, 300]] } },
  };
  lyrics.lyricsState.status = "ready";
  expect(JSON.parse(JSON.stringify(deskLyricsNow.value)).lines[0].words).toEqual([["风", 0, 500], ["起", 700, 300]]);
  const html = await render();
  expect(html).toContain('data-ink="风起"');
  expect(html).toContain('--sung:25%');
});
