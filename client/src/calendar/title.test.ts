import { describe, expect, it } from "vitest";
import { liveTitle } from "./title";

describe("liveTitle", () => {
  it("keeps only the broadcast's own title", () => {
    expect(liveTitle("【突击】贝拉突击: 【突击】继续看小当家！", "突击")).toBe("继续看小当家！");
    expect(liveTitle("【突击】乃琳突击: 【突击】早起看TGA颁奖！")).toBe("早起看TGA颁奖！");
    expect(liveTitle("【日常】贝拉直播: k氏沙龙", "日常")).toBe("k氏沙龙");
    expect(liveTitle("【日常】嘉然直播：嘉然冬天吃什么")).toBe("嘉然冬天吃什么");
  });
  it("keeps what a tag says beyond the type", () => {
    expect(liveTitle("【日常】思诺直播: 【2D鸣潮】一口气过完3.0", "日常")).toBe("【2D鸣潮】一口气过完3.0");
    expect(liveTitle("【突击】嘉然突击: 【突击/鸣潮】4.0前瞻！！", "突击")).toBe("【鸣潮】4.0前瞻！！");
  });
  it("leaves programmes and bare broadcasts readable", () => {
    expect(liveTitle("【节目】A-SOUL夜谈: 这一路走来", "节目")).toBe("A-SOUL夜谈: 这一路走来");
    expect(liveTitle("【节目】今州杯S16决赛", "节目")).toBe("今州杯S16决赛");
    expect(liveTitle("【日常】心宜直播", "日常")).toBe("心宜直播");
    expect(liveTitle("嘉然的生日会")).toBe("嘉然的生日会");
  });
  it("never ends empty", () => {
    expect(liveTitle("【突击】")).toBe("【突击】");
    expect(liveTitle("【突击】嘉然突击: 【突击】", "突击")).toBe("【突击】嘉然突击: 【突击】");
  });
});
