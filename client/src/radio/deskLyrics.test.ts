import { describe, expect, it } from "vitest";
import { clockTime, deskRows, lineAt, lineProgress, type DeskLyrics } from "./deskLyrics";

const lyrics: DeskLyrics = {
  has: true, title: "歌", artist: "嘉然",
  lines: [{ t: 2, text: "一" }, { t: 4, text: "二" }, { t: 8, text: "三" }],
};

describe("desk lyrics", () => {
  it("runs the clock only while playing", () => {
    expect(clockTime({ time: 10, at: 1000, playing: true }, 3500)).toBe(12.5);
    expect(clockTime({ time: 10, at: 1000, playing: false }, 3500)).toBe(10);
  });

  it("finds the line being sung, a line just ahead counting already", () => {
    expect(lineAt(lyrics.lines, 1)).toBe(-1);
    expect(lineAt(lyrics.lines, 1.9)).toBe(0);
    expect(lineAt(lyrics.lines, 5)).toBe(1);
    expect(lineAt(lyrics.lines, 100)).toBe(2);
    expect(lineAt([], 5)).toBe(-1);
  });

  it("fills a line until the next starts, the last one for a few seconds", () => {
    expect(lineProgress(lyrics.lines, 1, 6)).toBe(0.5);
    expect(lineProgress(lyrics.lines, 2, 11)).toBe(0.5);
    expect(lineProgress(lyrics.lines, 2, 30)).toBe(1);
  });

  it("takes turns between the rows", () => {
    expect(deskRows(lyrics, 0)).toEqual([{ text: "歌 - 嘉然", fill: null }, { text: "一", fill: null }]);
    expect(deskRows(lyrics, 3)).toEqual([{ text: "一", fill: 0.5 }, { text: "二", fill: null }]);
    expect(deskRows(lyrics, 6)).toEqual([{ text: "三", fill: null }, { text: "二", fill: 0.5 }]);
    expect(deskRows(lyrics, 9)[0]).toEqual({ text: "三", fill: 1 / 6 });
    expect(deskRows(lyrics, 9)[1]).toEqual({ text: "", fill: null });
  });

  it("shows the title alone without timed lines", () => {
    expect(deskRows({ ...lyrics, lines: [] }, 5)).toEqual([{ text: "歌 - 嘉然", fill: null }, { text: "", fill: null }]);
  });
});
