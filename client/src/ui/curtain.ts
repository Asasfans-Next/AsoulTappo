/**
 * A theatre curtain in two velvet halves under a scalloped valance, posed at time `t` of its closing or its opening
 * (panel/CurtainStage.vue). Closing, the halves come in from the sides with their hems trailing and drop into place.
 * Opening, the inner edges are hauled up and out first (the A-shaped opening of a tableau curtain), the rail follows,
 * and the gathered drapes slide off the stage.
 */
export type CurtainMove = "close" | "open";

const PLEATS = 6;
const HEM_STEPS = PLEATS * 16;
const ROWS = 60;
const OVERLAP = 14;
/** Height of the tie-back, in parts of the drape. */
const TIE = 0.6;

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** The share of `t` passed between `from` and `to`. */
export const span = (t: number, from: number, to: number) => clamp01((t - from) / (to - from));
const inOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const inCube = (x: number) => x * x * x;
const outCube = (x: number) => 1 - (1 - x) ** 3;

/** One half of the curtain, measured from its outer edge. */
export interface Drape {
  /** How wide the drape is at height `v` (0 the rail, 1 the hem), in px. */
  width: (v: number) => number;
  /** How far its outer edge has left the stage, in px. */
  away: number;
  /** How far the inner hem is hauled up, in parts of the height. */
  lift: number;
  /** Whether a rope is hauling it aside. */
  roped: boolean;
}

/** The drape at `t` of `move`, `full` px wide closed. */
export function drapeAt(move: CurtainMove, t: number, full: number): Drape {
  let rail: number;
  let tie: number;
  let hem: number;
  let away: number;
  let lift: number;
  if (move === "close") {
    rail = full * (0.14 + 0.86 * outCube(span(t, 0, 0.7)));
    tie = full * (0.1 + 0.9 * outCube(span(t, 0.05, 0.78)));
    // The hem trails the rail, then swings a little past the middle before it hangs still.
    hem = full * (0.26 + 0.74 * outCube(span(t, 0.14, 0.86)) + 0.035 * Math.sin(Math.PI * span(t, 0.8, 1)));
    away = (1 - outCube(span(t, 0, 0.72))) * full * 0.42;
    lift = 0.16 * (1 - inCube(span(t, 0, 0.7))) + 0.012 * Math.sin(Math.PI * span(t, 0.7, 0.92));
  } else {
    rail = full * (1 - 0.86 * inOut(span(t, 0.22, 0.88)));
    tie = full * (1 - 0.9 * inOut(span(t, 0, 0.64)));
    const swing = t > 0.6 ? 0.05 * Math.sin(2 * Math.PI * (t - 0.6) * 2.4) * Math.exp(-(t - 0.6) * 5) : 0;
    hem = full * (1 - 0.72 * inOut(span(t, 0.1, 0.76)) + swing);
    lift = 0.2 * inOut(span(t, 0.02, 0.6)) * (1 - 0.6 * inOut(span(t, 0.7, 1)));
    // Gathered, the drapes leave; at the end their widest part is past the stage's edge.
    away = inCube(span(t, 0.6, 1)) * (Math.max(rail, tie, hem) + 46);
  }
  const bent = (v: number) =>
    v <= TIE ? rail + (tie - rail) * (v / TIE) ** 1.7 : tie + (hem - tie) * ((v - TIE) / (1 - TIE)) ** 1.4;
  // Cloth rounds off the pinch where the rope holds it.
  const width = (v: number) => (bent(Math.max(0, v - 0.05)) + 2 * bent(v) + bent(Math.min(1, v + 0.05))) / 4;
  return { width, away, lift, roped: move === "open" };
}

const ROSE_GOLD = "#DBB577";
const GOLD = "#E4BD79";

/** One continuous strip of velvet. The long fall into shade and the short highlight vary with each fold. */
let velvetStrip: HTMLCanvasElement | undefined;
function velvet() {
  if (velvetStrip) return velvetStrip;
  const strip = document.createElement("canvas");
  strip.width = 2048;
  strip.height = 1;
  const ctx = strip.getContext("2d")!;
  const cloth = ctx.createLinearGradient(0, 0, strip.width, 0);
  for (let i = 0; i < PLEATS; i++) {
    const crest = i % 2 ? 0.42 : 0.54;
    cloth.addColorStop(i / PLEATS, "#401125");
    cloth.addColorStop((i + 0.15) / PLEATS, "#53162B");
    cloth.addColorStop((i + crest) / PLEATS, i % 2 ? "#852E43" : "#91354A");
    cloth.addColorStop((i + 0.74) / PLEATS, "#75213A");
    cloth.addColorStop((i + 0.92) / PLEATS, "#4B1227");
  }
  cloth.addColorStop(1, "#401125");
  ctx.fillStyle = cloth;
  ctx.fillRect(0, 0, strip.width, 1);
  velvetStrip = strip;
  return strip;
}

type Pt = [number, number];

/** Point of a drape at pleat position `u` (0 its outer edge, 1 its inner) and height `v`. */
function point(drape: Drape, h: number, u: number, v: number): Pt {
  const hem = h + 16 - drape.lift * h * u ** 2.4 + 5 * Math.sin(u * PLEATS * 2 * Math.PI) * v ** 4;
  return [-drape.away + u * drape.width(v), v * hem - 2];
}

function trace(ctx: CanvasRenderingContext2D, pts: Pt[], close: boolean) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (close) ctx.closePath();
}

/** One drape, drawn as the left one; the right one is its mirror image. */
function drawDrape(ctx: CanvasRenderingContext2D, drape: Drape, h: number) {
  const rows = Array.from({ length: ROWS }, (_, j) => j / (ROWS - 1));
  const edge = (u: number) => rows.map((v) => point(drape, h, u, v));
  const hemAt = (lower: number) =>
    Array.from({ length: HEM_STEPS + 1 }, (_, i) => {
      const u = i / HEM_STEPS;
      const [x, y] = point(drape, h, u, 1);
      return [x, y - lower] as Pt;
    });
  const lead = edge(1);
  const outline = [...edge(0), ...hemAt(0), ...lead.slice().reverse()];

  // The shadow it casts onto the page, past its inner edge.
  ctx.save();
  ctx.translate(14, 6);
  ctx.fillStyle = "rgb(40 4 10 / 0.22)";
  trace(ctx, outline, true);
  ctx.fill();
  ctx.restore();

  // Stretch the strip to the moving edge. A straight curtain takes one fill; a gathered one follows the
  // tie and hem in device-pixel-aligned rows so the folds bend without seams or hard colour steps.
  ctx.save();
  trace(ctx, outline, true);
  ctx.clip();
  ctx.translate(-drape.away, 0);
  const texture = velvet();
  const scale = ctx.getTransform().d;
  ctx.scale(1, 1 / scale);
  const straight = drape.lift === 0 && drape.width(0) === drape.width(TIE);
  const stops = straight ? [lead[0]!, lead[lead.length - 1]!] : lead;
  let y = 0;
  for (let i = 1; i < stops.length; i++) {
    const [x0] = stops[i - 1]!;
    const [x1, bottom] = stops[i]!;
    const end = i === stops.length - 1 ? Math.ceil(h * scale) : Math.round(bottom * scale);
    const steps = Math.min(end - y, Math.max(1, Math.ceil(Math.abs(x1 - x0) * scale)));
    const start = y;
    for (let k = 1; k <= steps; k++) {
      const next = Math.round(start + (end - start) * k / steps);
      const width = drape.away + x0 + (x1 - x0) * (k - 0.5) / steps;
      ctx.drawImage(texture, 0, y, width + 1, next - y);
      y = next;
    }
  }
  ctx.restore();

  // Lit from above, deepening toward the floor.
  const light = ctx.createLinearGradient(0, 0, 0, h);
  light.addColorStop(0, "rgb(255 208 166 / 0.14)");
  light.addColorStop(0.32, "rgb(255 208 166 / 0)");
  light.addColorStop(0.6, "rgb(16 2 5 / 0)");
  light.addColorStop(1, "rgb(16 2 5 / 0.4)");
  ctx.fillStyle = light;
  trace(ctx, outline, true);
  ctx.fill();

  // A rose-gold braid down the leading edge and along the hem, with the hem's fringe below it.
  ctx.lineJoin = "round";
  ctx.strokeStyle = ROSE_GOLD;
  ctx.lineWidth = 1.6;
  trace(ctx, lead, false);
  ctx.stroke();
  ctx.save();
  trace(ctx, outline, true);
  ctx.clip();
  ctx.lineWidth = 3;
  ctx.strokeStyle = GOLD;
  trace(ctx, hemAt(30), false);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgb(232 178 106 / 0.8)";
  ctx.beginPath();
  const fringe = Math.round(drape.width(1) / 4);
  for (let i = 0; i <= fringe; i++) {
    const [x, y] = point(drape, h, i / Math.max(1, fringe), 1);
    ctx.moveTo(x, y - 28);
    ctx.lineTo(x, y - 17);
  }
  ctx.stroke();
  ctx.restore();

  // The rope and its tassel show once the pinch is clear.
  const gathered = drape.roped ? clamp01((1 - drape.width(TIE) / Math.max(1, drape.width(0)) - 0.35) * 4) : 0;
  if (gathered > 0) {
    const [x, y] = point(drape, h, 1, TIE);
    ctx.save();
    ctx.globalAlpha = gathered;
    ctx.lineCap = "round";
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-drape.away, y - 22);
    ctx.quadraticCurveTo((x - drape.away) / 2, y + 14, x + 3, y);
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let k = -3; k <= 3; k++) {
      ctx.moveTo(x + 3, y + 6);
      ctx.lineTo(x + 3 + k * 2.6, y + 34);
    }
    ctx.stroke();
    ctx.fillStyle = "#F2C97E";
    ctx.beginPath();
    ctx.arc(x + 3, y + 3, 6.5, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }
}

/** The scalloped valance over the top of the stage, hung with marquee bulbs and tassels; `up` px raised. */
function drawValance(ctx: CanvasRenderingContext2D, w: number, up: number) {
  const count = Math.max(3, Math.round(w / 180));
  const step = w / count;
  ctx.save();
  ctx.translate(0, -up);
  const fill = ctx.createLinearGradient(0, 0, 0, 58);
  fill.addColorStop(0, "#832C43");
  fill.addColorStop(1, "#461123");
  for (let i = 0; i < count; i++) {
    const x0 = i * step;
    const x1 = x0 + step;
    const mx = x0 + step / 2;
    ctx.beginPath();
    ctx.moveTo(x0, -6);
    ctx.lineTo(x1, -6);
    ctx.lineTo(x1, 24);
    ctx.quadraticCurveTo(mx, 62, x0, 24);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    // Folds sagging in the cloth, each a lit line over its shadow.
    for (const [from, sag] of [[6, 30], [15, 45]] as const) {
      for (const [dy, style] of [[0, "rgb(255 176 160 / 0.2)"], [3, "rgb(24 1 6 / 0.34)"]] as const) {
        ctx.beginPath();
        ctx.moveTo(x0 + 4, from + dy);
        ctx.quadraticCurveTo(mx, sag + dy, x1 - 4, from + dy);
        ctx.lineWidth = 2;
        ctx.strokeStyle = style;
        ctx.stroke();
      }
    }
    ctx.beginPath();
    ctx.moveTo(x1, 24);
    ctx.quadraticCurveTo(mx, 62, x0, 24);
    ctx.lineWidth = 2;
    ctx.strokeStyle = GOLD;
    ctx.stroke();
    for (let k = 0; k < 7; k++) {
      const s = (k + 0.5) / 7;
      const a = (1 - s) ** 2;
      const b = 2 * (1 - s) * s;
      const c = s ** 2;
      const x = a * x1 + b * mx + c * x0;
      const y = a * 24 + b * 62 + c * 24 - 6;
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, 2 * Math.PI);
      ctx.fillStyle = "rgb(255 214 150 / 0.3)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, 2 * Math.PI);
      ctx.fillStyle = "#FFF4DE";
      ctx.fill();
    }
  }
  for (let i = 0; i <= count; i++) {
    const x = i * step;
    ctx.beginPath();
    for (let k = -2; k <= 2; k++) {
      ctx.moveTo(x, 26);
      ctx.lineTo(x + k * 3, 46);
    }
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = GOLD;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, 26, 5, 0, 2 * Math.PI);
    ctx.fillStyle = "#F2C97E";
    ctx.fill();
  }
  ctx.restore();
}

/** The whole stage, `w` by `h` px, at `t` of `move`. */
export function drawCurtain(ctx: CanvasRenderingContext2D, w: number, h: number, move: CurtainMove, t: number): void {
  const drape = drapeAt(move, t, w / 2 + OVERLAP);
  drawDrape(ctx, drape, h);
  ctx.save();
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  drawDrape(ctx, drape, h);
  ctx.restore();
  const up = move === "close" ? 80 * (1 - outCube(span(t, 0, 0.6))) : 80 * inCube(span(t, 0.62, 1));
  drawValance(ctx, w, up);
}
