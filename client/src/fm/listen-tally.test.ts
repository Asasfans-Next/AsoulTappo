import { describe, expect, test } from "vitest";
import { atSegmentEnd, ListenTally, segmentPlayedSec } from "./listen-tally";

function play(tally: ListenTally, key: string, from: number, to: number, step = 0.25): number[] {
  const hits: number[] = [];
  for (let time = from; time <= to + 1e-9; time += step) {
    if (tally.progress(key, time)) hits.push(Number(time.toFixed(3)));
  }
  return hits;
}

describe("收听计时", () => {
  test("从 playing 起累计，满 10 秒记一次，同一轮之后不再记", () => {
    const tally = new ListenTally();
    expect(play(tally, "1:a", 0, 9.75)).toEqual([]);
    expect(play(tally, "1:a", 10, 60)).toEqual([10]);
  });

  test("后台标签页时间更新变稀（每 3 秒一次）照样累计", () => {
    const tally = new ListenTally();
    expect(play(tally, "1:a", 0, 15, 3)).toEqual([12]);
  });

  test("恰好 10 秒的演唱完整播完：开头从 playing 算起，结尾在暂停和播完时结算最后一小段", () => {
    const tally = new ListenTally();
    expect(tally.progress("1:a", 0)).toBe(false);
    expect(play(tally, "1:a", 0.25, 9.75)).toEqual([]);
    expect(tally.pause("1:a", 10)).toBe(true);
    expect(tally.finish("1:a", 10, 10)).toBe(false);
  });

  test("暂停时结算到暂停那一刻，暂停期间不累计，恢复后从 playing 接着算；缓冲时进度不动", () => {
    const tally = new ListenTally();
    play(tally, "1:a", 0, 4);
    expect(tally.pause("1:a", 4.125)).toBe(false);
    expect(tally.progress("1:a", 4.125)).toBe(false);
    for (let i = 0; i < 20; i += 1) expect(tally.progress("1:a", 4.125)).toBe(false);
    expect(play(tally, "1:a", 4.375, 9.875)).toEqual([]);
    expect(tally.progress("1:a", 10.125)).toBe(true);
  });

  test("拖动和跳转（seeking）跳过的部分不算，往前往后都一样；没有 seeking 的倒退也不算", () => {
    const tally = new ListenTally();
    play(tally, "1:a", 0, 5);
    tally.jump();
    expect(play(tally, "1:a", 120, 124.75)).toEqual([]);
    tally.jump();
    expect(tally.progress("1:a", 30)).toBe(false);
    expect(tally.progress("1:a", 2)).toBe(false);
    expect(tally.progress("1:a", 2.25)).toBe(true);
  });

  test("同一首换音源、多段录播进下一段时接着累计", () => {
    const tally = new ListenTally();
    play(tally, "1:a", 0, 6);
    expect(tally.progress("1:a", 6.5)).toBe(false);
    tally.jump();
    expect(play(tally, "1:a", 6.5, 9.75)).toEqual([]);
    expect(play(tally, "1:a", 10, 10.25)).toEqual([10]);
  });

  test("换歌后从零开始：快速切走再切回来也不继承上一轮", () => {
    const tally = new ListenTally();
    play(tally, "1:a", 0, 9);
    tally.reset();
    tally.reset();
    expect(play(tally, "1:a", 0, 9.75)).toEqual([]);
    expect(play(tally, "1:a", 10, 10)).toEqual([10]);
  });

  test("计时绑定账号：换号或重新登录后从零开始，上一个账号已记过的不影响新账号", () => {
    const tally = new ListenTally();
    play(tally, "1:a", 0, 9);
    expect(play(tally, "2:a", 9, 10)).toEqual([]);
    expect(play(tally, "2:a", 10.25, 19)).toEqual([19]);
    expect(play(tally, "3:a", 19, 29)).toEqual([29]);
  });

  test("单曲循环播完重新开始算新的一轮，再满 10 秒再记一次", () => {
    const tally = new ListenTally();
    expect(play(tally, "1:a", 0, 30)).toEqual([10]);
    expect(tally.finish("1:a", 30, 30)).toBe(false);
    tally.jump();
    expect(play(tally, "1:a", 0, 30)).toEqual([10]);
  });

  test("录播分段的短演唱自然播完：时间更新落在结尾容差内就按结尾算，播完结算用同一个进度", () => {
    const tally = new ListenTally();
    for (let time = 100; time < 107.85; time += 0.25) tally.progress("1:clip", segmentPlayedSec(time, 100, 108));
    expect(atSegmentEnd(107.9, 108)).toBe(true);
    expect(segmentPlayedSec(107.9, 100, 108)).toBe(8);
    expect(tally.progress("1:clip", segmentPlayedSec(107.9, 100, 108))).toBe(false);
    expect(tally.finish("1:clip", segmentPlayedSec(107.9, 100, 108), 8)).toBe(true);
    expect(segmentPlayedSec(103, 100, 108)).toBe(3);
    expect(segmentPlayedSec(42, 0, null)).toBe(42);
  });

  test("短于 10 秒的演唱靠播放走到结尾时记一次；拖到结尾、没播过、长演唱没满 10 秒的不记", () => {
    const tally = new ListenTally();
    play(tally, "1:short", 0, 5.75);
    expect(tally.pause("1:short", 6)).toBe(false);
    expect(tally.finish("1:short", 6, 6)).toBe(true);

    play(tally, "1:dragged", 0, 1);
    tally.jump();
    expect(tally.progress("1:dragged", 6)).toBe(false);
    expect(tally.pause("1:dragged", 6)).toBe(false);
    expect(tally.finish("1:dragged", 6, 6)).toBe(false);

    expect(tally.finish("1:never", 0, 6)).toBe(false);

    play(tally, "1:long", 0, 8);
    expect(tally.finish("1:long", 8, 240)).toBe(false);
  });
});
