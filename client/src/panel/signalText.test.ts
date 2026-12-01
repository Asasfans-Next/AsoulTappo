import { describe, expect, it } from "vitest";
import { garble, garbleFrames, NOISE } from "./signalText";

describe("signal text", () => {
  it("lets the new line through a few characters at a time, the rest noise", () => {
    const zero = () => 0;
    expect(garble("新皮肤", "AULOS", 0, zero)).toBe(NOISE[0]!.repeat(5));
    expect(garble("新皮肤", "AULOS", 2, zero)).toBe(`AU${NOISE[0]!.repeat(3)}`);
    expect(garble("新皮肤", "AULOS", 5, zero)).toBe("AULOS");
  });

  it("shrinks a longer line toward the new one's length", () => {
    expect([...garble("三位成员换了新装扮", "接管", 1, () => 0)].length).toBeLessThan(9);
    expect(garble("三位成员换了新装扮", "接管", 2)).toBe("接管");
  });

  it("ends each run of frames on the new line", () => {
    const frames = garbleFrames("新皮肤", "AULOS", 6);
    expect(frames).toHaveLength(6);
    expect(frames.at(-1)).toBe("AULOS");
    expect(frames[0]).not.toContain("A");
  });
});
