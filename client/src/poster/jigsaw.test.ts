import { describe, expect, it } from "vitest";
import { cutPoster, KNOB_REACH, outline, reverseEdge, type Point } from "./jigsaw";

const W = 3360, H = 1890, COLS = 21, ROWS = 12;

function inside(poly: Point[], p: Point): boolean {
  let yes = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) yes = !yes;
  }
  return yes;
}
const near = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;

describe("cutPoster", () => {
  it("cuts a poster the same way every time, and another poster another way", () => {
    const a = cutPoster("asoul2026-kv", COLS, ROWS, W, H);
    expect(cutPoster("asoul2026-kv", COLS, ROWS, W, H)).toEqual(a);
    expect(cutPoster("diana-2027", COLS, ROWS, W, H)).not.toEqual(a);
    expect(a.pieces).toHaveLength(COLS * ROWS);
    expect(a.pieces.map((p) => p.index)).toEqual(a.pieces.map((p) => p.row * COLS + p.col));
  });

  it("gives neighbours the same edge, walked the other way", () => {
    const { pieces } = cutPoster("asoul2026-kv", COLS, ROWS, W, H);
    for (const p of pieces) {
      const right = pieces[p.index + 1];
      if (p.col < COLS - 1 && right) expect(reverseEdge(right.edges[3])).toEqual(p.edges[1]);
      const below = pieces[p.index + COLS];
      if (below) expect(reverseEdge(below.edges[0])).toEqual(p.edges[2]);
    }
  });

  it("closes every outline and keeps the poster's own edges straight", () => {
    const { pieces } = cutPoster("asoul2026-kv", COLS, ROWS, W, H);
    for (const p of pieces) {
      for (let k = 0; k < 4; k++) {
        const end = p.edges[k]!.curves.at(-1)![2];
        expect(near(end, p.edges[(k + 1) % 4]!.from)).toBe(true);
      }
      const along = (k: number, axis: "x" | "y", at: number) =>
        [p.edges[k]!.from, ...p.edges[k]!.curves.flat()].every((q) => Math.abs(q[axis] - at) < 1e-9);
      if (p.row === 0) expect(along(0, "y", 0)).toBe(true);
      if (p.row === ROWS - 1) expect(along(2, "y", H)).toBe(true);
      if (p.col === 0) expect(along(3, "x", 0)).toBe(true);
      if (p.col === COLS - 1) expect(along(1, "x", W)).toBe(true);
    }
  });

  it("keeps the knobs within their reach of the cell", () => {
    const { pieces } = cutPoster("asoul2026-kv", COLS, ROWS, W, H);
    const cw = W / COLS, ch = H / ROWS, reach = KNOB_REACH * Math.max(cw, ch) + 1e-6;
    for (const p of pieces) {
      const [x, y, w, h] = p.bounds;
      expect(x).toBeGreaterThanOrEqual(p.col * cw - reach);
      expect(y).toBeGreaterThanOrEqual(p.row * ch - reach);
      expect(x + w).toBeLessThanOrEqual((p.col + 1) * cw + reach);
      expect(y + h).toBeLessThanOrEqual((p.row + 1) * ch + reach);
    }
  });

  it("covers every point of the poster with exactly one piece", () => {
    for (const id of ["asoul2026-kv", "x", "bella-2027-birthday"]) {
      const cut = cutPoster(id, COLS, ROWS, W, H);
      const polys = cut.pieces.map((p) => ({ p, poly: outline(p, 24) }));
      // A grid of points that stays off the straight cell lines, where the outlines run.
      for (let gy = 0; gy < 120; gy++) {
        for (let gx = 0; gx < 200; gx++) {
          const pt = { x: ((gx + 0.37) / 200) * W, y: ((gy + 0.61) / 120) * H };
          const col = Math.floor(pt.x / (W / COLS)), row = Math.floor(pt.y / (H / ROWS));
          const near = polys.filter(({ p }) => Math.abs(p.col - col) <= 1 && Math.abs(p.row - row) <= 1);
          const hits = near.filter(({ poly }) => inside(poly, pt)).length;
          expect(hits, `${id} at ${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).toBe(1);
        }
      }
    }
  });
});
