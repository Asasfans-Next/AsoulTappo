import { describe, expect, it } from "vitest";
import { buildHeatmap, cellLabel, firstDay, HEAT_WEEKS, levelOf, longestStreak } from "./tapHeatmap";

const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

describe("week alignment", () => {
  it("starts on the Monday 52 weeks before this week's and ends today, a Wednesday", () => {
    expect(firstDay("2026-12-09")).toBe("2025-12-08");
    const map = buildHeatmap([], "2026-12-09");
    expect(map.columns).toHaveLength(HEAT_WEEKS);
    for (const column of map.columns) expect(weekday(column[0].day)).toBe(0);
    expect(map.columns[0][0].day).toBe("2025-12-08");
    expect(map.columns.slice(0, -1).every((c) => c.length === 7)).toBe(true);
    expect(map.columns.at(-1)!.map((c) => c.day)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
    const days = map.columns.flat().map((c) => c.day);
    expect(days.every((d, i) => i === 0 || d === plus(days[i - 1], 1))).toBe(true);
  });

  it("draws one cell in the last column on a Monday and seven on a Sunday", () => {
    expect(buildHeatmap([], "2026-12-07").columns.at(-1)!.map((c) => c.day)).toEqual(["2026-12-07"]);
    const sunday = buildHeatmap([], "2026-12-13");
    expect(sunday.columns.at(-1)).toHaveLength(7);
    expect(sunday.columns.flat()).toHaveLength(HEAT_WEEKS * 7);
  });
});

describe("month labels", () => {
  it("sit over the first column whose Monday is in the month", () => {
    const { months } = buildHeatmap([], "2026-12-09");
    expect(months[0]).toEqual({ col: 0, label: "12月" });
    expect(months[1]).toEqual({ col: 4, label: "1月" }); // Monday 2026-01-05
    expect(months.at(-1)).toEqual({ col: 52, label: "12月" }); // Monday 2026-12-07
    expect(months).toHaveLength(13);
    const map = buildHeatmap([], "2026-12-09");
    for (const m of months.slice(1)) {
      const monday = map.columns[m.col][0].day;
      expect(`${+monday.slice(5, 7)}月`).toBe(m.label);
      expect(+monday.slice(8, 10)).toBeLessThanOrEqual(7);
    }
  });

  it("drop the leading month when the next one starts too close", () => {
    const { months } = buildHeatmap([], "2026-12-28"); // first column: Monday 2025-12-29
    expect(months[0]).toEqual({ col: 1, label: "1月" });
    expect(months.filter((m) => m.label === "12月").map((m) => m.col)).toEqual([49]); // only Monday 2026-12-07
  });
});

describe("levels", () => {
  it("are quartiles of the days with taps", () => {
    const level = levelOf([1, 2, 3, 4, 5, 6, 7, 8, 0, 0]);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(level)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it("put the best day on level 4, even alone or tied", () => {
    expect(levelOf([500])(500)).toBe(4);
    expect([3, 3, 3].map(levelOf([3, 3, 3]))).toEqual([4, 4, 4]);
    expect(levelOf([1, 9, 9, 9])(9)).toBe(4);
    expect(levelOf([1, 9, 9, 9])(1)).toBe(1);
    expect(levelOf([])(0)).toBe(0);
  });

  it("come from the days in the grid only", () => {
    const map = buildHeatmap([{ day: "2025-12-07", taps: 10000 }, { day: "2026-12-01", taps: 10 },
      { day: "2026-12-10", taps: 99999 }], "2026-12-09");
    const lit = map.columns.flat().filter((c) => c.level);
    expect(lit).toEqual([{ day: "2026-12-01", taps: 10, level: 4, label: "12月1日 周二 · 10 下" }]);
    expect(map.total).toBe(10);
    expect(map.best).toBe(10);
  });
});

describe("streaks", () => {
  it("count consecutive days and break on an empty one", () => {
    expect(longestStreak([{ taps: 1 }, { taps: 2 }, { taps: 3 }, { taps: 0 }, { taps: 4 }, { taps: 5 }])).toBe(3);
    expect(longestStreak([])).toBe(0);
  });

  it("run across week columns and stop at gaps in the server's list", () => {
    const days = ["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-03", "2026-12-04"]
      .map((day) => ({ day, taps: 5 }));
    const map = buildHeatmap(days, "2026-12-09");
    expect(map.streak).toBe(4); // Saturday to Tuesday, over the turn of the week
    expect(map.total).toBe(30);
  });

  it("reach today in the partial week", () => {
    const days = ["2026-12-07", "2026-12-08", "2026-12-09"].map((day) => ({ day, taps: 1 }));
    expect(buildHeatmap(days, "2026-12-09").streak).toBe(3);
  });
});

describe("tooltips", () => {
  it("name the day, its weekday and the taps", () => {
    expect(cellLabel("2026-12-09", 1234)).toBe("12月9日 周三 · 1,234 下");
    expect(cellLabel("2026-12-13", 0)).toBe("12月13日 周日 · 没有敲击");
  });
  it("names the year of last year's days, so the two Decembers tell apart", () => {
    const map = buildHeatmap([], "2026-12-09");
    expect(map.columns[0]![0]!.label).toBe("2025年12月8日 周一 · 没有敲击");
    expect(map.columns.at(-1)!.at(-1)!.label).toBe("12月9日 周三 · 没有敲击");
  });
});
