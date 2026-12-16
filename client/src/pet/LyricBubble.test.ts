import { afterEach, expect, it } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { setPlayerState } from "../fm/player-store";
import { together } from "../radio/together";
import { settings } from "../stores/settings";
import LyricBubble from "./LyricBubble.vue";
import { lyricMenu, lyricShown } from "./lyricMenu";

const song = { id: "bili:BV1", title: "雪落下的声音", members: ["嘉然", "贝拉"], verificationState: "verified", durationMs: 200_000 };
const render = () => renderToString(createSSRApp({ render: () => h(LyricBubble, { shift: 0, below: false }) }));

afterEach(() => {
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
