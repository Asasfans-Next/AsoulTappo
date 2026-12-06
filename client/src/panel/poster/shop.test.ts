import { describe, expect, it } from "vitest";
import { stepsOf } from "./shop";

describe("stepsOf", () => {
  it("counts the pieces in and the repeats in a row, pull by pull", () => {
    const steps = stepsOf(252, 130, 3, [
      { piece: 4, fresh: false }, { piece: 9, fresh: true }, { piece: 2, fresh: false }, { piece: 7, fresh: false },
    ]);
    expect(steps.map((s) => [s.have, s.dry])).toEqual([[130, 4], [131, 0], [131, 1], [131, 2]]);
    expect(steps.map((s) => s.piece)).toEqual([4, 9, 2, 7]);
  });

  it("marks the pieces that fill another quarter, and the one that makes it whole", () => {
    // Quarters of 252 are at 63, 126 and 189.
    const steps = stepsOf(252, 61, 0, [{ piece: 1, fresh: true }, { piece: 2, fresh: true }, { piece: 3, fresh: true }]);
    expect(steps.map((s) => s.quarter)).toEqual([false, true, false]);
    expect(stepsOf(252, 188, 5, [{ piece: 0, fresh: false }, { piece: 8, fresh: true }]).map((s) => s.quarter)).toEqual([false, true]);
    const last = stepsOf(252, 251, 9, [{ piece: 100, fresh: true }]);
    expect(last).toEqual([{ piece: 100, fresh: true, have: 252, dry: 0, quarter: false, whole: true }]);
  });

  it("marks a quarter once even when several are crossed by a small poster", () => {
    const steps = stepsOf(4, 0, 0, [0, 1, 2, 3].map((piece) => ({ piece, fresh: true })));
    expect(steps.map((s) => [s.quarter, s.whole])).toEqual([[true, false], [true, false], [true, false], [false, true]]);
  });
});
