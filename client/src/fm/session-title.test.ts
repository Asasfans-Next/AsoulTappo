import { expect, test } from "vitest";
import { parseSessionTitle } from "./session-title";

test("官方录播去掉直播回放前缀和末尾日期，方括号标签放进 tags，几点场单独给出", () => {
  expect(parseSessionTitle("【直播回放】【3D】蝴蝶来过 2026年11月26日20点场")).toEqual({ name: "蝴蝶来过", tags: ["3D"], hour: 20 });
  expect(parseSessionTitle("【直播回放】【突击/鸣潮】来玩galgame！ 2026年11月27日11点场"))
    .toEqual({ name: "来玩galgame！", tags: ["突击/鸣潮"], hour: 11 });
  expect(parseSessionTitle("【直播回放】【3D】小然我呀，也是有脾气的！ 2024年1月5日9点场").hour).toBe(9);
});

test("成员自己投稿的录屏去掉成员名标签、点分日期、紧凑日期和录屏完整版后缀", () => {
  expect(parseSessionTitle("【心宜】2026.11.28【3D生日会】心之轨迹 直播录屏完整版"))
    .toEqual({ name: "心之轨迹", tags: ["3D生日会"], hour: null });
  expect(parseSessionTitle("【心宜】20250709『深夜电台』直播录屏完整版")).toEqual({ name: "深夜电台", tags: [], hour: null });
  expect(parseSessionTitle("【心宜】2026.04.21『【才艺】来练琴了』 直播录屏完整版"))
    .toEqual({ name: "来练琴了", tags: ["才艺"], hour: null });
  expect(parseSessionTitle("【思诺·2D】『唱歌儿～』录屏完整版")).toEqual({ name: "唱歌儿～", tags: ["2D"], hour: null });
  expect(parseSessionTitle("【心宜&思诺】 KTV翻唱合集《水星记》| 命题KTV").tags).toEqual([]);
  expect(parseSessionTitle("【直播录屏】3.7嘉然生日会 完整录屏")).toEqual({ name: "3.7嘉然生日会", tags: [], hour: null });
});

test("录像类标签只留前面的类别，团体名标签去掉，成员名混在标签里时只留其余部分", () => {
  expect(parseSessionTitle("【思诺】 我来了！小螺！【电台直播录像】")).toEqual({ name: "我来了！小螺！", tags: ["电台"], hour: null });
  expect(parseSessionTitle("【心宜电台】 和小球打电话~【突击录播回放】"))
    .toEqual({ name: "和小球打电话~", tags: ["心宜电台", "突击"], hour: null });
  expect(parseSessionTitle("【A-SOUL】嘉然 2023.02.25 胆小勿入！然比的试胆大会！【直播录像】"))
    .toEqual({ name: "嘉然 胆小勿入！然比的试胆大会！", tags: [], hour: null });
  expect(parseSessionTitle("【A-SOUL夜谈】2025.03.22 【1D】太上头了【直播录像】"))
    .toEqual({ name: "太上头了", tags: ["A-SOUL夜谈", "1D"], hour: null });
  expect(parseSessionTitle("【心宜生日会】闪耀·虚拟穹顶  【录播回放】")).toEqual({ name: "闪耀·虚拟穹顶", tags: ["心宜生日会"], hour: null });
});

test("早期歌回标题只去掉开头的横线日期，标题里属于名字的年份保留", () => {
  expect(parseSessionTitle("2021-02-06 乃琳 歌回")).toEqual({ name: "乃琳 歌回", tags: [], hour: null });
  expect(parseSessionTitle("A-SOUL小剧场86期 23.8.19【B限】2023纳凉晚会 【直播录像】"))
    .toEqual({ name: "A-SOUL小剧场86期 2023纳凉晚会", tags: ["B限"], hour: null });
  expect(parseSessionTitle("【直播回放】【3D】2025年过去了，我很怀念它 2025年12月30日19点场").name).toBe("2025年过去了，我很怀念它");
});

test("拆完什么都不剩时场次名用原标题", () => {
  expect(parseSessionTitle("【直播回放】【3D】 2026年11月26日20点场"))
    .toEqual({ name: "【直播回放】【3D】 2026年11月26日20点场", tags: ["3D"], hour: 20 });
});
