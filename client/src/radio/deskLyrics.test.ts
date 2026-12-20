import { describe, expect, it } from "vitest";
import { clockTime, deskFrame, wordCursor, deskLine, lineAt, untilNextLine, type DeskLyrics } from "./deskLyrics";

const lyrics: DeskLyrics = {
  has: true, title: "歌", artist: "嘉然",
  lines: [{ t: 2, text: "一" }, { t: 4, text: "二" }, { t: 8, text: "三" }],
};

describe("desk lyrics", () => {
  it("runs the clock only while playing", () => {
    expect(clockTime({ time: 10, at: 1000, playing: true }, 3500)).toBe(12.5);
    expect(clockTime({ time: 10, at: 1000, playing: true, buffering: true }, 3500)).toBe(10);
    expect(clockTime({ time: 10, at: 1000, playing: false }, 3500)).toBe(10);
  });

  it("finds the line being sung, a line just ahead counting already", () => {
    expect(lineAt(lyrics.lines, 1)).toBe(-1);
    expect(lineAt(lyrics.lines, 1.9)).toBe(0);
    expect(lineAt(lyrics.lines, 5)).toBe(1);
    expect(lineAt(lyrics.lines, 100)).toBe(2);
    expect(lineAt([], 5)).toBe(-1);
  });

  it("counts down to the next line, the same lead early", () => {
    expect(untilNextLine(lyrics.lines, 0)).toBeCloseTo(1.88);
    expect(untilNextLine(lyrics.lines, 3)).toBeCloseTo(0.88);
    expect(untilNextLine(lyrics.lines, 3.88)).toBeCloseTo(4);
    expect(untilNextLine(lyrics.lines, 9)).toBeNull();
    expect(untilNextLine([], 9)).toBeNull();
  });

  it("shows the line being sung, the title before the first", () => {
    expect(deskLine(lyrics, 0)).toBe("歌 - 嘉然");
    expect(deskLine(lyrics, 3)).toBe("一");
    expect(deskLine(lyrics, 6)).toBe("二");
    expect(deskLine(lyrics, 100)).toBe("三");
    expect(deskLine({ ...lyrics, artist: "" }, 0)).toBe("歌");
  });

  it("shows the title alone without timed lines", () => {
    expect(deskLine({ ...lyrics, lines: [] }, 5)).toBe("歌 - 嘉然");
  });
});

it("逐字显示按实际起点换行，停顿保留已唱进度，回拖后重算", () => {
  const data: DeskLyrics = { ...lyrics, lines: [
    { t: 2, text: "星光", words: [["星", 0, 500], ["光", 1500, 1000]] },
    { t: 6, text: "晚风" },
  ] };
  expect(deskFrame(data, 1.94, "").index).toBe(-1);
  const at = (t: number) => {
    const frame = deskFrame(data, t, "");
    return wordCursor(frame.words!, frame.elapsed);
  };
  expect(at(2.25)).toBe(0.5);
  expect(at(3.25)).toBe(1);
  expect(at(4)).toBe(1.5);
  expect(at(5.99)).toBe(2);
  expect(at(2)).toBe(0);
  expect(deskFrame(data, 6, "").text).toBe("晚风");
});
