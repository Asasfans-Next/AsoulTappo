// The cut of a poster into jigsaw pieces, the same for everyone: worked out from the poster's id. Every inner edge is one
// curve with a knob, out to one side or the other; the two pieces it parts both use it, one each way, so they fit
// exactly. The poster's own edges are straight. Points are in poster pixels.
//
// A knob edge runs from 0 to 1 along the edge and up to KNOB × 3 (plus its jitter) across it, in three cubic curves:
// shoulder, bulb, shoulder.

export interface Point { x: number; y: number }
/** A run of cubic curves from `from`: each step is two control points and where it ends. */
export interface EdgePath { from: Point; curves: [Point, Point, Point][] }
export interface PieceShape {
  index: number;
  col: number;
  row: number;
  /** Clockwise from the top left corner: top, right, bottom, left, each ending where the next begins. */
  edges: [EdgePath, EdgePath, EdgePath, EdgePath];
  /** What the piece covers, knobs included: left, top, width, height. */
  bounds: [number, number, number, number];
}
export interface Cut { cols: number; rows: number; width: number; height: number; pieces: PieceShape[] }

/** The knob's size across the edge, as a part of its length. */
const KNOB = 0.095;
/** How far the knob's points stray, as a part of the edge's length. */
const JITTER = 0.035;
/** How far across its edge a knob can reach, as a part of the edge's length. */
export const KNOB_REACH = KNOB * 3 + JITTER;

/** A number from a string (FNV-1a). */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
/** Numbers 0 to 1 from a seed (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Knob { flip: 1 | -1; a: number; b: number; c: number; d: number; e: number }

/** A knob edge from [p] to [q]; it bulges to the left of the way from p to q when flip is 1. */
function knobEdge(p: Point, q: Point, k: Knob): EdgePath {
  const ux = q.x - p.x, uy = q.y - p.y;
  // Across: the left of the way, scaled to the edge's length.
  const vx = uy * k.flip, vy = -ux * k.flip;
  const at = (s: number, h: number): Point => ({ x: p.x + ux * s + vx * h, y: p.y + uy * s + vy * h });
  const t = KNOB, { a, b, c, d, e } = k;
  return {
    from: at(0, 0),
    curves: [
      [at(0.2, a), at(0.5 + b + d, -t + c), at(0.5 - t + b, t + c)],
      [at(0.5 - 2 * t + b - d, 3 * t + c), at(0.5 + 2 * t + b - d, 3 * t + c), at(0.5 + t + b, t + c)],
      [at(0.5 + b + d, -t + c), at(0.8, e), at(1, 0)],
    ],
  };
}
const straight = (p: Point, q: Point): EdgePath => ({
  from: p,
  curves: [[{ x: p.x + (q.x - p.x) / 3, y: p.y + (q.y - p.y) / 3 }, { x: p.x + (q.x - p.x) * 2 / 3, y: p.y + (q.y - p.y) * 2 / 3 }, q]],
});

/** The same edge walked the other way. */
export function reverseEdge(edge: EdgePath): EdgePath {
  const points = [edge.from, ...edge.curves.flat()].reverse();
  const curves: [Point, Point, Point][] = [];
  for (let i = 1; i < points.length; i += 3) curves.push([points[i]!, points[i + 1]!, points[i + 2]!]);
  return { from: points[0]!, curves };
}

/** The cut of the poster [id] into [cols] × [rows] pieces over [width] × [height] pixels. */
export function cutPoster(id: string, cols: number, rows: number, width: number, height: number): Cut {
  const next = random(hash(`poster:${id}:${cols}x${rows}`));
  const jitter = () => (next() * 2 - 1) * JITTER;
  const knob = (): Knob => ({ flip: next() < 0.5 ? 1 : -1, a: jitter(), b: jitter(), c: jitter(), d: jitter(), e: jitter() });
  const X = (c: number) => (width * c) / cols;
  const Y = (r: number) => (height * r) / rows;
  // horizontal[r][c]: the edge above row r under column c, left to right; vertical[r][c]: the edge left of column c in
  // row r, top to bottom.
  const horizontal: EdgePath[][] = [];
  for (let r = 0; r <= rows; r++) {
    horizontal.push([]);
    for (let c = 0; c < cols; c++) {
      const p = { x: X(c), y: Y(r) }, q = { x: X(c + 1), y: Y(r) };
      horizontal[r]!.push(r === 0 || r === rows ? straight(p, q) : knobEdge(p, q, knob()));
    }
  }
  const vertical: EdgePath[][] = [];
  for (let r = 0; r < rows; r++) {
    vertical.push([]);
    for (let c = 0; c <= cols; c++) {
      const p = { x: X(c), y: Y(r) }, q = { x: X(c), y: Y(r + 1) };
      vertical[r]!.push(c === 0 || c === cols ? straight(p, q) : knobEdge(p, q, knob()));
    }
  }
  const pieces: PieceShape[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const edges: PieceShape["edges"] = [
        horizontal[r]![c]!, vertical[r]![c + 1]!, reverseEdge(horizontal[r + 1]![c]!), reverseEdge(vertical[r]![c]!),
      ];
      const xs = edges.flatMap((e) => [e.from.x, ...e.curves.flat().map((p) => p.x)]);
      const ys = edges.flatMap((e) => [e.from.y, ...e.curves.flat().map((p) => p.y)]);
      const left = Math.min(...xs), top = Math.min(...ys);
      pieces.push({ index: r * cols + c, col: c, row: r, edges, bounds: [left, top, Math.max(...xs) - left, Math.max(...ys) - top] });
    }
  }
  return { cols, rows, width, height, pieces };
}

/** The piece's outline as a polygon, each curve cut into [steps] straight runs. */
export function outline(piece: PieceShape, steps = 12): Point[] {
  const out: Point[] = [];
  for (const edge of piece.edges) {
    let p0 = edge.from;
    for (const [p1, p2, p3] of edge.curves) {
      for (let i = 0; i < steps; i++) {
        const t = i / steps, u = 1 - t;
        out.push({
          x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
          y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
        });
      }
      p0 = p3;
    }
  }
  return out;
}

/** The piece's outline traced on a canvas path (a Path2D or a context), in poster pixels. */
export function tracePiece(path: { moveTo(x: number, y: number): void; bezierCurveTo(...a: number[]): void; closePath(): void }, piece: PieceShape): void {
  path.moveTo(piece.edges[0].from.x, piece.edges[0].from.y);
  for (const edge of piece.edges) {
    for (const [p1, p2, p3] of edge.curves) path.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
  }
  path.closePath();
}
