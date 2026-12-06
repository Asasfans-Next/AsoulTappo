import { describe, expect, it } from "vitest";
import type { ManifestPoster } from "./manifest";
import { chanceText, decodeBits, encodeBits, openPosters, posterOdds, pullsLeft, sureCount } from "./posters";

const RULES = { sure: 0.5, pity: 9 };

describe("decodeBits", () => {
  it("reads bit i of byte i >> 3, low bit first", () => {
    // 0b00000101, 0b10000000: pieces 0, 2 and 15.
    const bits = decodeBits(btoa(String.fromCharCode(0b101, 0b10000000)), 16);
    expect([...bits].flatMap((b, i) => (b ? [i] : []))).toEqual([0, 2, 15]);
  });

  it("takes missing bits as not held and leaves bits past the pieces out", () => {
    expect([...decodeBits(btoa("\xff"), 12)]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0]);
    expect([...decodeBits(btoa("\xff\xff"), 3)]).toEqual([1, 1, 1]);
    expect([...decodeBits("", 4)]).toEqual([0, 0, 0, 0]);
    expect([...decodeBits("not base64!", 4)]).toEqual([0, 0, 0, 0]);
  });

  it("reads back what encodeBits writes", () => {
    const held = Array.from({ length: 252 }, (_, i) => (i * 7) % 3 === 0 ? 1 : 0);
    expect([...decodeBits(encodeBits(held), 252)]).toEqual(held);
  });
});

describe("posterOdds", () => {
  it("promises a new piece every pull before the sure part is done", () => {
    expect(sureCount(252, 0.5)).toBe(126);
    expect(posterOdds(252, 0, 0, RULES)).toEqual({ chance: 1, sureIn: 1, sure: true });
    expect(posterOdds(252, 125, 0, RULES)).toEqual({ chance: 1, sureIn: 1, sure: true });
  });

  it("then gives what is left over the pieces past the sure part, and counts the repeats down to the pity", () => {
    const at = posterOdds(252, 130, 3, RULES);
    expect(at.chance).toBeCloseTo(0.968, 3);
    expect(at.sureIn).toBe(7);
    expect(at.sure).toBe(false);
    // The end of the sure part: certain as well, by either rule.
    expect(posterOdds(252, 126, 0, RULES)).toEqual({ chance: 1, sureIn: 1, sure: false });
    expect(posterOdds(252, 127, 0, RULES)).toMatchObject({ sureIn: 10, sure: false });
    expect(posterOdds(252, 127, 0, RULES).chance).toBeCloseTo(125 / 126, 6);
    expect(posterOdds(252, 227, 0, RULES).chance).toBeCloseTo(25 / 126, 6);
  });

  it("makes the pull after the pity's repeats certain", () => {
    expect(posterOdds(252, 250, 8, RULES)).toMatchObject({ sureIn: 2 });
    expect(posterOdds(252, 250, 9, RULES)).toEqual({ chance: 1, sureIn: 1, sure: false });
  });

  it("promises nothing once the poster is whole", () => {
    expect(posterOdds(252, 252, 4, RULES)).toEqual({ chance: 0, sureIn: 0, sure: false });
  });

  it("follows the rules it is given", () => {
    expect(sureCount(252, 0.4)).toBe(101);
    expect(posterOdds(252, 102, 7, { sure: 0.4, pity: 7 })).toMatchObject({ chance: 1, sureIn: 1 });
    expect(posterOdds(252, 102, 6, { sure: 0.4, pity: 7 })).toMatchObject({ sureIn: 2 });
  });
});

describe("pullsLeft", () => {
  it("counts the most pulls the poster can still take, up to ten", () => {
    expect(pullsLeft(252, 0, 0, RULES)).toBe(10);
    expect(pullsLeft(252, 251, 0, RULES)).toBe(10);
    expect(pullsLeft(252, 251, 6, RULES)).toBe(4);
    expect(pullsLeft(252, 251, 9, RULES)).toBe(1);
    expect(pullsLeft(252, 252, 0, RULES)).toBe(0);
    expect(pullsLeft(4, 0, 0, { sure: 1, pity: 9 })).toBe(4);
  });
});

describe("chanceText", () => {
  it("writes whole percents, with a decimal below 10", () => {
    expect(chanceText(1)).toBe("100%");
    expect(chanceText(0.968)).toBe("97%");
    expect(chanceText(0.0397)).toBe("4%");
    expect(chanceText(0.0794)).toBe("7.9%");
  });
});

describe("openPosters", () => {
  const poster = { id: "kv", cols: 21, rows: 12, width: 3360, height: 1890 } as ManifestPoster;
  const at = Date.parse("2026-12-20T20:00:00+08:00");
  it("lists the posters this build has, from their start on", () => {
    const list = [
      { id: "kv", price: 160, sure: 0.5, pity: 9, start: "2026-12-20T20:00:00+08:00" },
      { id: "elsewhere", price: 160, sure: 0.5, pity: 9, start: "2026-12-01T00:00:00+08:00" },
    ];
    expect(openPosters(list, at - 1, [poster])).toEqual([]);
    expect(openPosters(list, at, [poster]).map((c) => c.id)).toEqual(["kv"]);
    expect(openPosters(undefined, at, [poster])).toEqual([]);
    expect(openPosters([{ ...list[0]!, start: "soon" }], at, [poster])).toEqual([]);
  });
});
