// What a poster looks like on a 2D canvas: the picture in colour with its signatures in gold paint marker, the same faded
// to a pale grey where pieces are missing, the pieces cut out of it with a little relief, and the light that runs along
// a signature in the order it was written. Nothing here runs by itself: a caller draws a frame when it needs one.
//
// The poster may come from another origin without CORS: its pixels are drawn, never read. A signature's are read, from
// the photocards' art bundled with the client (src/photo/art.ts): R is the ink, G when the pen reaches it (0 to 1), B the
// distance to the stroke's edge (0.5 on it, 1 is 12 texels outside, 0 as far inside).
import type { ManifestPoster } from "../manifest";
import { seriesArt } from "../photo/art";
import { cutPoster, tracePiece, type Cut, type PieceShape } from "./jigsaw";

export interface SignInk {
  /** In poster pixels: left, top, width, height. */
  box: readonly [number, number, number, number];
  /** How long it took to write. */
  ms: number;
  url: string;
}
/** The signatures over a poster that this build has the art of. */
export function posterSigns(poster: ManifestPoster): SignInk[] {
  return poster.signs.flatMap((s) => {
    const art = seriesArt(s.series)?.signs[s.member];
    return art && s.box[2] > 0 && s.box[3] > 0 ? [{ box: s.box, ms: art.ms, url: art.url }] : [];
  });
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => ok(img);
    img.onerror = () => bad(new Error(`image ${url}`));
    img.src = url;
  });
}

/** A signature read at the size it is drawn: its ink and when the pen reaches each pixel, 0 to 1. */
interface SignPixels { x: number; y: number; w: number; h: number; ink: Float32Array; time: Float32Array; edge: Float32Array; ms: number }

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function readSign(img: HTMLImageElement, ink: SignInk, k: number): SignPixels | null {
  const x = Math.round(ink.box[0] * k), y = Math.round(ink.box[1] * k);
  const w = Math.round(ink.box[2] * k), h = Math.round(ink.box[3] * k);
  if (w < 2 || h < 2) return null;
  const c = canvas(w, h);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, w, h);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
  const n = w * h, out = { x, y, w, h, ink: new Float32Array(n), time: new Float32Array(n), edge: new Float32Array(n), ms: ink.ms };
  for (let i = 0; i < n; i++) {
    out.ink[i] = data[i * 4]! / 255;
    out.time[i] = data[i * 4 + 1]! / 255;
    out.edge[i] = data[i * 4 + 2]! / 255;
  }
  return out;
}

const PEN_INK = [0.78, 0.57, 0.2], PEN_DEEP = [0.47, 0.3, 0.07], PEN_LIT = [1.0, 0.92, 0.66], PEN_EDGE = [0.2, 0.11, 0.03];
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The signature in gold paint marker, lit from the top left, with the faint dark line paint leaves at its edge. */
function goldSign(s: SignPixels): HTMLCanvasElement {
  const c = canvas(s.w, s.h);
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(s.w, s.h);
  const d = img.data;
  const at = (x: number, y: number) => s.edge[Math.min(s.h - 1, Math.max(0, y)) * s.w + Math.min(s.w - 1, Math.max(0, x))]!;
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++) {
      const i = y * s.w + x;
      const ink = s.ink[i]!;
      const from = (s.edge[i]! - 0.5) * 24;
      const halo = 0.4 * Math.min(1, Math.max(0, 1.2 - from));
      // The slope of the stroke's edge: lighter on the side toward the light.
      const gx = at(x + 1, y) - at(x - 1, y), gy = at(x, y + 1) - at(x, y - 1);
      const len = Math.hypot(gx, gy);
      const side = len > 1e-4 ? ((-gx - gy) * Math.SQRT1_2) / len : 0;
      const shine = Math.min(1, Math.max(0, 0.5 + side * 0.32 * smooth(-5.5, -1, from) + ((x * 7 + y * 13) % 11) / 110 - 0.045));
      const a = smooth(0, 0.5, shine), b = smooth(0.5, 1, shine);
      const alpha = ink + halo * (1 - ink);
      for (let ch = 0; ch < 3; ch++) {
        const gold = (PEN_DEEP[ch]! + (PEN_INK[ch]! - PEN_DEEP[ch]!) * a) * (1 - b) + PEN_LIT[ch]! * b;
        const lit = gold * ink + PEN_EDGE[ch]! * halo * (1 - ink);
        d[i * 4 + ch] = alpha > 0 ? Math.round((lit / alpha) * 255) : 0;
      }
      d[i * 4 + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** What a poster is drawn from at one size: its pictures, its pieces and its signatures. */
export interface PosterLayers {
  /** Canvas pixels. */
  w: number;
  h: number;
  /** Canvas pixels to a poster pixel. */
  k: number;
  color: HTMLCanvasElement;
  /** Null when only the colour is wanted. */
  grey: HTMLCanvasElement | null;
  cut: Cut;
  paths: Path2D[];
  signs: SignPixels[];
}

/** The pictures loaded for a poster: the picture and its signatures. */
export interface PosterArt { poster: ManifestPoster; img: HTMLImageElement; signs: { ink: SignInk; img: HTMLImageElement }[] }
export async function loadPosterArt(poster: ManifestPoster, url: string): Promise<PosterArt> {
  const inks = posterSigns(poster);
  const [img, ...signs] = await Promise.all([loadImage(url), ...inks.map((i) => loadImage(i.url).catch(() => null))]);
  return { poster, img, signs: inks.flatMap((ink, i) => (signs[i] ? [{ ink, img: signs[i] }] : [])) };
}

/** Traces a piece's outline onto [path] at [k] canvas pixels to a poster pixel. */
function traceScaled(path: Path2D, piece: PieceShape, k: number): void {
  tracePiece({
    moveTo: (x, y) => path.moveTo(x * k, y * k),
    bezierCurveTo: (...a: number[]) => path.bezierCurveTo(a[0]! * k, a[1]! * k, a[2]! * k, a[3]! * k, a[4]! * k, a[5]! * k),
    closePath: () => path.closePath(),
  }, piece);
}
/** A piece's outline at the canvas' scale. */
function piecePath(piece: PieceShape, k: number): Path2D {
  const p = new Path2D();
  traceScaled(p, piece, k);
  return p;
}

/** Everything the poster is drawn from at [w] × [h] canvas pixels; [grey] for the board, without for the poster alone. */
export function buildLayers(art: PosterArt, w: number, h: number, grey = true): PosterLayers {
  const { poster } = art;
  const k = w / poster.width;
  const signs = art.signs.map((s) => readSign(s.img, s.ink, k)).filter((s): s is SignPixels => !!s);
  const golds = signs.map(goldSign);
  const color = canvas(w, h);
  const cc = color.getContext("2d")!;
  cc.imageSmoothingQuality = "high";
  cc.drawImage(art.img, 0, 0, w, h);
  signs.forEach((s, i) => cc.drawImage(golds[i]!, s.x, s.y));

  const cut = cutPoster(poster.id, poster.cols, poster.rows, poster.width, poster.height);
  const paths = grey ? cut.pieces.map((p) => piecePath(p, k)) : [];
  let pale: HTMLCanvasElement | null = null;
  if (grey) {
    // Out of focus: drawn small, about eight pixels a piece, and back up.
    const small = canvas(poster.cols * 8, poster.rows * 8);
    const sc = small.getContext("2d")!;
    sc.imageSmoothingQuality = "high";
    sc.drawImage(art.img, 0, 0, small.width, small.height);
    pale = canvas(w, h);
    const g = pale.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(small, 0, 0, w, h);
    // The signatures stay sharp, so the poster is known from the first pull.
    signs.forEach((s, i) => g.drawImage(golds[i]!, s.x, s.y));
    g.globalCompositeOperation = "saturation";
    g.fillStyle = "#808080";
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "rgba(247, 244, 242, 0.66)";
    g.fillRect(0, 0, w, h);
    // The cut, faintly.
    g.strokeStyle = "rgba(70, 50, 60, 0.12)";
    g.lineWidth = Math.max(1, w / 1400);
    for (const p of paths) g.stroke(p);
  }
  return { w, h, k, color, grey: pale, cut, paths, signs };
}

/** The relief along a piece's edge: lit along its top left, shaded along the other side. */
function drawRelief(ctx: CanvasRenderingContext2D, layers: PosterLayers, path: Path2D): void {
  const d = Math.max(1, layers.w / 1100);
  ctx.save();
  ctx.clip(path);
  ctx.lineWidth = d * 2;
  ctx.translate(d, d);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
  ctx.stroke(path);
  ctx.translate(-2 * d, -2 * d);
  ctx.strokeStyle = "rgba(40, 20, 30, 0.28)";
  ctx.stroke(path);
  ctx.restore();
}

/** A piece put in its place: the picture through its outline, with its relief. */
export function drawPiece(ctx: CanvasRenderingContext2D, layers: PosterLayers, index: number, dx = 0, dy = 0): void {
  const path = layers.paths[index];
  if (!path) return;
  ctx.save();
  ctx.translate(dx, dy);
  ctx.save();
  ctx.clip(path);
  ctx.drawImage(layers.color, 0, 0);
  ctx.restore();
  drawRelief(ctx, layers, path);
  ctx.restore();
}

/** The board: the pale poster, and the pieces held in colour. */
export function drawBoard(ctx: CanvasRenderingContext2D, layers: PosterLayers, held: ArrayLike<number>): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, layers.w, layers.h);
  // A whole poster is one picture again: no cut shows.
  if (!layers.grey || layers.paths.every((_, i) => held[i])) {
    ctx.drawImage(layers.color, 0, 0);
    return;
  }
  ctx.drawImage(layers.grey, 0, 0);
  // Every piece held at once through one outline, then each one's relief.
  const all = new Path2D();
  let any = false;
  for (const piece of layers.cut.pieces) {
    if (!held[piece.index]) continue;
    any = true;
    traceScaled(all, piece, layers.k);
  }
  if (!any) return;
  ctx.save();
  ctx.clip(all);
  ctx.drawImage(layers.color, 0, 0);
  ctx.restore();
  for (let i = 0; i < layers.paths.length; i++) if (held[i]) drawRelief(ctx, layers, layers.paths[i]!);
}

/** A piece by itself, on a canvas of its own: where it goes on the board, in canvas pixels, and the canvas. */
export function pieceSprite(layers: PosterLayers, index: number): { x: number; y: number; canvas: HTMLCanvasElement } | null {
  const piece = layers.cut.pieces[index];
  if (!piece) return null;
  const pad = 2;
  const x = Math.floor(piece.bounds[0] * layers.k) - pad, y = Math.floor(piece.bounds[1] * layers.k) - pad;
  const c = canvas(piece.bounds[2] * layers.k + pad * 2 + 1, piece.bounds[3] * layers.k + pad * 2 + 1);
  drawPiece(c.getContext("2d")!, layers, index, -x, -y);
  return { x, y, canvas: c };
}

/**
 * The light along the signatures, one after another in the order they were written: [at] milliseconds in, drawn on
 * [ctx] (cleared first). false once it has run its course.
 */
export function drawGleam(ctx: CanvasRenderingContext2D, layers: PosterLayers, at: number): boolean {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, layers.w, layers.h);
  let start = 0;
  for (const s of layers.signs) {
    const span = gleamSpan(s.ms);
    if (at < start + span) {
      paintGleam(ctx, s, (at - start) / span);
      return true;
    }
    start += span * 0.85;
  }
  return false;
}
const gleamSpan = (ms: number) => Math.min(2400, Math.max(1100, ms * 0.9));
/** How long the light takes over every signature of the layers. */
export const gleamLength = (layers: PosterLayers) =>
  layers.signs.reduce((n, s, i) => n + gleamSpan(s.ms) * (i === layers.signs.length - 1 ? 1 : 0.85), 0);

/** What a signature's light is drawn with, kept from frame to frame. */
const frames = new WeakMap<SignPixels, { layer: HTMLCanvasElement; img: ImageData }>();
/** The band of light where the pen is at [p] of the way (a little before the start to a little past the end). */
function paintGleam(ctx: CanvasRenderingContext2D, s: SignPixels, p: number): void {
  const t = -0.06 + p * 1.14;
  let made = frames.get(s);
  if (!made) frames.set(s, made = { layer: canvas(s.w, s.h), img: ctx.createImageData(s.w, s.h) });
  const { layer, img } = made;
  const d = img.data;
  d.fill(0);
  let sx = 0, sy = 0, sw = 0;
  for (let i = 0; i < s.ink.length; i++) {
    const ink = s.ink[i]!;
    if (ink < 0.02) continue;
    const off = s.time[i]! - t;
    // The band, and a short glow left behind it.
    const band = Math.exp(-(off * off) / 0.0016);
    const tail = off < 0 ? 0.35 * Math.exp(off / 0.08) : 0;
    const a = Math.min(1, ink * (band + tail));
    if (a < 0.01) continue;
    d[i * 4] = 255;
    d[i * 4 + 1] = 238;
    d[i * 4 + 2] = 182;
    d[i * 4 + 3] = Math.round(a * 255);
    if (band > 0.6) {
      sx += (i % s.w) * band;
      sy += Math.floor(i / s.w) * band;
      sw += band;
    }
  }
  layer.getContext("2d")!.putImageData(img, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.drawImage(layer, s.x, s.y);
  // The pen's tip: where the band is brightest.
  if (sw > 0) {
    const x = s.x + sx / sw, y = s.y + sy / sw, r = Math.max(10, Math.min(s.w, s.h) * 0.12);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    const fade = Math.min(1, p * 8, (1 - p) * 8);
    glow.addColorStop(0, `rgba(255, 244, 210, ${0.85 * fade})`);
    glow.addColorStop(0.35, `rgba(255, 214, 140, ${0.32 * fade})`);
    glow.addColorStop(1, "rgba(255, 200, 120, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
}
