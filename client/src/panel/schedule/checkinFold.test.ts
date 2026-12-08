import { describe, expect, it } from "vitest";
import { flight, insetOf } from "./checkinFold";

describe("insetOf", () => {
  it("clips a layer down to a box inside it", () => {
    expect(insetOf({ x: 16, y: 12, w: 776, h: 216 }, 812, 654, "16px 16px 0 0"))
      .toBe("inset(12px 20px 426px 16px round 16px 16px 0 0)");
  });

  it("keeps fractions to two places", () => {
    expect(insetOf({ x: 18.333, y: 0, w: 100, h: 50 }, 200, 50, "0")).toBe("inset(0px 81.67px 0px 18.33px round 0)");
  });
});

describe("flight", () => {
  it("moves centre to centre and scales evenly to fit", () => {
    // A card 200 × 260 into a square 32 × 44: the width is the tighter fit.
    expect(flight({ x: 300, y: 160, w: 200, h: 260 }, { x: 60, y: 150, w: 32, h: 44 })).toEqual({ dx: -324, dy: -118, s: 0.16 });
  });

  it("leaves an empty box where it is", () => {
    expect(flight({ x: 0, y: 0, w: 0, h: 0 }, { x: 10, y: 10, w: 20, h: 20 }).s).toBe(1);
  });
});
