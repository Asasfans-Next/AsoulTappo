import { describe, expect, it } from "vitest";
import { formTear, TEAR_JOLT } from "./formTear";

const pictures = { first: "first.webp", second: "second.webp" };

describe("the tear of a skin changing form", () => {
  it("goes from the picture left to the one coming, in bands of both", () => {
    const on = formTear({ on: true, name: "嘉然Aulos" }, { on: false, name: "嘉然Aulos" }, pictures)!;
    expect([on.from, on.to]).toEqual(["first.webp", "second.webp"]);
    const off = formTear({ on: false, name: "嘉然Aulos" }, { on: true, name: "嘉然Aulos" }, pictures)!;
    expect([off.from, off.to]).toEqual(["second.webp", "first.webp"]);
    expect(on.bands.length).toBeGreaterThan(2);
  });
  it("keeps each band on the picture and its slips within the jolt", () => {
    for (const random of [() => 0, () => 0.999]) {
      const { bands } = formTear({ on: true, name: "a" }, { on: false, name: "a" }, pictures, random)!;
      for (const band of bands) {
        const top = parseFloat(band["--top"]!), bottom = parseFloat(band["--bottom"]!);
        expect(top).toBeGreaterThanOrEqual(0);
        expect(bottom).toBeGreaterThanOrEqual(0);
        expect(top + bottom).toBeLessThan(100);
        for (const slip of [band["--a"]!, band["--b"]!]) expect(Math.abs(parseFloat(slip))).toBeLessThanOrEqual(TEAR_JOLT);
      }
    }
  });
  it("is none where the form did not change, the pet became another skin, or the skin fades", () => {
    expect(formTear({ on: true, name: "a" }, { on: true, name: "a" }, pictures)).toBe(null);
    expect(formTear({ on: true, name: "b" }, { on: false, name: "a" }, pictures)).toBe(null);
    expect(formTear({ on: true, name: "a" }, { on: false, name: "a" }, null)).toBe(null);
  });
});
