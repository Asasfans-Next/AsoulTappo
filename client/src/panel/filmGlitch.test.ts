import { describe, expect, it } from "vitest";
import { burstAt, ENTRY_BURSTS, STEP_MS } from "./filmGlitch";

describe("film glitch bursts", () => {
  it("holds each frame of a burst for a step, weakening a little, and rests between bursts", () => {
    const first = burstAt(ENTRY_BURSTS, 0);
    expect(first.amp).toBe(1);
    expect(first.mark).toBe(true);
    // The same frame is held until the next step.
    expect(burstAt(ENTRY_BURSTS, STEP_MS - 1).step).toBe(first.step);
    const next = burstAt(ENTRY_BURSTS, STEP_MS);
    expect(next.step).not.toBe(first.step);
    expect(next.amp).toBeLessThan(first.amp);
    expect(next.mark).toBe(false);
    expect(burstAt(ENTRY_BURSTS, 380).amp).toBe(0);
    expect(burstAt(ENTRY_BURSTS, 5000).amp).toBe(0);
  });

  it("takes the hardest where bursts overlap", () => {
    const b = burstAt([{ at: 0, ms: 200, amp: 0.3 }, { at: 100, ms: 200, amp: 0.9 }], 150);
    expect(b.amp).toBeGreaterThan(0.8);
  });
});
