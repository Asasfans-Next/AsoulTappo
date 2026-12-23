import { describe, expect, it } from "vitest";
import { MEMBER_COLORS } from "../../characterMeta";
import { faceIds, festivalOf, inkOn, memberLook, splitProgramme, splitTag, stayText } from "./memberLook";

const luminance = (hex: string) => [1, 3, 5].map((i) => {
  const c = parseInt(hex.slice(i, i + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe("memberLook", () => {
  it("has the three of A-SOUL stand for a group stream, and those named when any are", () => {
    expect(faceIds(["asoul"])).toEqual(["diana", "eileen", "bella"]);
    expect(faceIds(["asoul", "bella"])).toEqual(["bella"]);
    expect(faceIds(["gladys", "fiona"])).toEqual(["fiona", "gladys"]);
    expect(faceIds(["ava"])).toEqual([]);
  });

  it("letters every member's colour in an ink that reads on it", () => {
    for (const color of Object.values(MEMBER_COLORS)) expect(contrast(color, inkOn(color)), color).toBeGreaterThan(4.5);
  });

  it("stands several members on their colours side by side, and nobody on the theme's", () => {
    expect(memberLook(["fiona", "gladys"]).wash).toMatch(/^linear-gradient\(90deg, .*, .*\)$/);
    expect(memberLook([]).wash).toBe("var(--c-500)");
  });

  it("knows a celebration only by a show's title", () => {
    expect(festivalOf({ label: "节目", title: "【节目】六周年纪念直播: 好戏开场" })).toBe("六周年");
    expect(festivalOf({ label: "日常", title: "【日常】心宜直播: 【2D】先看生日会tag再看电影！" })).toBeNull();
    expect(festivalOf({ label: "节目", title: "【节目】A-SOUL夜谈: 这一路走来" })).toBeNull();
  });

  it("splits a programme from what this one is called", () => {
    expect(splitProgramme("A-SOUL团综: 谁是卧底")).toEqual({ programme: "A-SOUL团综", name: "谁是卧底" });
    expect(splitProgramme("今日宜取暖")).toEqual({ programme: "", name: "今日宜取暖" });
  });

  it("takes a title's own tag apart from it", () => {
    expect(splitTag("【3D歌舞】今日宜取暖")).toEqual({ tag: "3D歌舞", rest: "今日宜取暖" });
    expect(splitTag("想球……")).toEqual({ tag: "", rest: "想球……" });
    expect(splitTag("【2D】")).toEqual({ tag: "", rest: "【2D】" });
  });

  it("says how long it stayed in words", () => {
    expect([0, 59, 2760, 3600, 3900].map(stayText)).toEqual(["0 分", "0 分", "46 分", "1 小时", "1 小时 5 分"]);
  });
});
