// How large the panel can be drawn on a monitor, as src-tauri/src/panel_place.rs `fit` draws it: the settings page
// offers only the sizes that monitor can show.
import { PANEL_BASE, PANEL_SIZES } from "../stores/settings";

/** The panel's page in CSS px (`panel_place::PAGE`). */
const PAGE: readonly [number, number] = [1000, 720];
/** What the window keeps clear of the work area's sides, in total, in the monitor's pixels (`panel_place::ROOM`). */
const ROOM = 20;
/** The drawn sizes the native side accepts (`panel_place::SCALES`). */
const DRAWN = [PANEL_SIZES[0] * PANEL_BASE, PANEL_SIZES[1] * PANEL_BASE] as const;
/** A step on the slider has to draw the panel at least this much larger than the one below it to be offered. */
const MIN_GAIN = 0.02;

/**
 * The zoom `fit` draws the panel's page (`page`, CSS px: its own size or the one it was stretched to) at on a work area
 * of `areaW`×`areaH` monitor pixels, `scale` of them to a logical pixel, for the drawn size `picked`: the pick, down to
 * what fits, but not below the pick itself or 1.
 */
export function drawnZoom(areaW: number, areaH: number, scale: number, picked: number,
  page: readonly [number, number] = PAGE): number {
  const pick = Math.min(DRAWN[1], Math.max(DRAWN[0], picked));
  const room = Math.min((areaW - ROOM) / (page[0] * scale), (areaH - ROOM) / (page[1] * scale));
  return Math.max(Math.min(pick, room), Math.min(pick, 1));
}

/**
 * The largest size on the settings page (`panelSize`, PANEL_SIZES in steps of 0.1) that draws the panel visibly larger
 * than the step below it on this work area. Larger picks come down to the same size (`fit`), so they are not offered.
 */
export function largestPanelSize(areaW: number, areaH: number, scale: number,
  page: readonly [number, number] = PAGE): number {
  if (!(areaW > 0 && areaH > 0 && scale > 0)) return PANEL_SIZES[1];
  const first = Math.round(PANEL_SIZES[0] * 10);
  const last = Math.round(PANEL_SIZES[1] * 10);
  let best = first;
  let drawn = drawnZoom(areaW, areaH, scale, (first / 10) * PANEL_BASE, page);
  for (let step = first + 1; step <= last; step++) {
    const next = drawnZoom(areaW, areaH, scale, (step / 10) * PANEL_BASE, page);
    if (next - drawn < MIN_GAIN) break;
    best = step;
    drawn = next;
  }
  return best / 10;
}
