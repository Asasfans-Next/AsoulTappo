import { describe, expect, it } from "vitest";
import { PANEL_SIZES } from "../stores/settings";
import { drawnZoom, largestPanelSize } from "./panelFit";

describe("panelFit", () => {
  it("draws the pick where it fits and the work area's limit where it does not", () => {
    // 1920×1080 at 125% with the taskbar hidden: 1060 / 900 of height to spare.
    expect(drawnZoom(1920, 1080, 1.25, 1.1)).toBeCloseTo(1.1);
    expect(drawnZoom(1920, 1080, 1.25, 1.54)).toBeCloseTo(1060 / 900);
    // Below 1 the window is cut to the work area, and the page keeps the pick up to 1.
    expect(drawnZoom(1366, 728, 1.25, 1.54)).toBe(1);
    expect(drawnZoom(1366, 728, 1.25, 0.88)).toBeCloseTo(0.88);
  });

  it("offers the sizes up to the first one the work area cuts down", () => {
    // The player's log: picks from 1.2 on all came out at 1.18, so 1.1 (1.21 drawn, cut to 1.18) is the last.
    expect(largestPanelSize(1920, 1080, 1.25)).toBe(1.1);
    // With a 60 px taskbar 1.1 would draw only 1% larger than 1.0: not offered.
    expect(largestPanelSize(1920, 1020, 1.25)).toBe(1);
    // 1080p at 100%: up to 1.41 drawn, so 1.3 (1.43, cut to 1.41) is the last; 1440p at 125% and 4K at 150% take all.
    expect(largestPanelSize(1920, 1032, 1)).toBe(1.3);
    expect(largestPanelSize(2560, 1380, 1.25)).toBe(PANEL_SIZES[1]);
    expect(largestPanelSize(3840, 2088, 1.5)).toBe(PANEL_SIZES[1]);
    // A small laptop screen still keeps the sizes below 1.
    expect(largestPanelSize(1366, 728, 1.25)).toBe(0.9);
  });

  it("measures a stretched page as the native side draws it", () => {
    // A page stretched twice as wide fits 1920 at 100% only at 1 (cut to the work area), so only sizes up to 1 count.
    expect(drawnZoom(1920, 1032, 1, 1.54, [2000, 720])).toBe(1);
    expect(largestPanelSize(1920, 1032, 1, [2000, 720])).toBe(0.9);
    // A narrow, tall page on the same monitor has more room than the locked one's 1.3.
    expect(largestPanelSize(1920, 1032, 1, [800, 600])).toBe(PANEL_SIZES[1]);
  });

  it("offers every size when the monitor is unknown", () => {
    expect(largestPanelSize(0, 0, 0)).toBe(PANEL_SIZES[1]);
    expect(largestPanelSize(Number.NaN, 1080, 1)).toBe(PANEL_SIZES[1]);
  });
});
