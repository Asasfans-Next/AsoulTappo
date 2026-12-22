import { expect, test } from "vitest";
import type { PerformanceDTO, PerformanceRemovalDTO } from "../fm/asfm";
import { byPerformanceDate } from "./playlist-order";
import type { TrackListItem } from "./trackText";

const track = (id: string, date: string, sessionId: string | null = null, sessionTrackOrder?: number | null) =>
  ({ id, date, sessionId, sessionTrackOrder }) as PerformanceDTO;
const removed = (id: string, date: string) => ({ id, date, reasonCode: "manual" }) as PerformanceRemovalDTO;
const ids = (items: readonly TrackListItem[]) => items.map((item) => item.id).join(" ");

test("同一天的两场各自归在一起，场内按演唱顺序", () => {
  const items = [
    track("b2", "2026-03-04", "s-b", 2), track("a2", "2026-03-04", "s-a", 2), track("b1", "2026-03-04", "s-b", 1),
    track("a1", "2026-03-04", "s-a", 1),
  ];
  expect(ids(byPerformanceDate(items, false))).toBe("a1 a2 b1 b2");
});

test("同场没有顺序值的排在有值的后面，彼此保持歌单顺序", () => {
  const items = [
    track("x", "2026-03-04", "s", null), track("three", "2026-03-04", "s", 3), track("y", "2026-03-04", "s"),
    track("zero", "2026-03-04", "s", 0),
  ];
  expect(ids(byPerformanceDate(items, false))).toBe("zero three x y");
  expect(ids(byPerformanceDate(items, true))).toBe("zero three x y");
});

test("同一天不知道场次的排在当天最后，彼此保持歌单顺序", () => {
  const items = [
    removed("gone", "2026-03-04"), track("solo", "2026-03-04"), track("a", "2026-03-04", "s", 1),
    track("next", "2026-03-05", "t", 1),
  ];
  expect(ids(byPerformanceDate(items, false))).toBe("a gone solo next");
  expect(ids(byPerformanceDate(items, true))).toBe("next a gone solo");
});

test("反转只改日期的先后，没有日期的两个方向都在最后，已下架的照常参与", () => {
  const items = [
    removed("gone", ""), track("new2", "2026-05-01", "s2", 2), track("undated", ""), track("old", "2025-01-01", "s1", 1),
    removed("mid", "2025-06-01"), track("new1", "2026-05-01", "s2", 1),
  ];
  expect(ids(byPerformanceDate(items, false))).toBe("old mid new1 new2 gone undated");
  expect(ids(byPerformanceDate(items, true))).toBe("new1 new2 mid old gone undated");
});

test("保存的顺序不变", () => {
  const items = Object.freeze([track("b", "2026-05-01"), track("a", "2025-01-01")]);
  expect(ids(byPerformanceDate(items, false))).toBe("a b");
  expect(ids(items)).toBe("b a");
});
