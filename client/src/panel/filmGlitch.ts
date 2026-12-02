// The signal of a series' film breaking up (panel/StageFilm.vue): in bursts, a frame held at a time (STEP_MS, as the
// pool title's jitter, panel/titleJitter.ts), the picture is redrawn on a canvas over the clip, half its size: its
// channels torn apart, bands of it slipped sideways and some of them tinted or inverted, blocks of it smeared,
// coarsened or blanked in the title's fire and the jitter's cyan and magenta, over static and scan lines, and at its
// worst the series' mark flashing through. Between bursts the canvas is hidden and the clip plays as it is.

/** Each frame of a burst is held this long. */
export const STEP_MS = 70;

export interface Burst {
  /** When it starts, in ms on the clock it is kept by. */
  at: number;
  ms: number;
  /** How hard, 0 to 1. */
  amp: number;
  /** The series' mark flashes through. */
  mark?: boolean;
}

/** How hard the picture breaks up at `now`, and which frame of which burst it is on: the burst going on, the
 *  hardest where they overlap; a burst's last frame is a little weaker than its first. */
export function burstAt(bursts: readonly Burst[], now: number): { amp: number; step: number; mark: boolean } {
  let amp = 0, step = -1, mark = false;
  bursts.forEach((b, i) => {
    if (now < b.at || now >= b.at + b.ms) return;
    const n = Math.floor((now - b.at) / STEP_MS);
    const a = b.amp * (1 - 0.35 * Math.min(1, (now - b.at) / b.ms));
    if (a > amp) {
      amp = a;
      step = i * 1000 + n;
      mark = !!b.mark && n % 2 === 0;
    }
  });
  return { amp, step, mark };
}

/** The opening's bursts from when the film comes up (ms): the signal taken over, then aftershocks. */
export const ENTRY_BURSTS: readonly Burst[] = [
  { at: 0, ms: 330, amp: 1, mark: true },
  { at: 430, ms: 170, amp: 0.8 },
  { at: 720, ms: 120, amp: 0.62, mark: true },
  { at: 1010, ms: 80, amp: 0.45 },
];
/** On the stage video's own glitch hits in its intro (seconds into it), so they read as the same breaking up. */
export const CLIP_BURSTS: readonly Burst[] = [
  { at: 3.77, ms: 260, amp: 0.7 },
  { at: 4.13, ms: 120, amp: 0.42 },
  { at: 5.27, ms: 100, amp: 0.4 },
  { at: 5.67, ms: 100, amp: 0.4 },
  { at: 6.17, ms: 160, amp: 0.55 },
].map((b) => ({ ...b, at: b.at * 1000 }));
/** As the film pushes into the stage. */
export const PUSH_BURST: Omit<Burst, "at"> = { ms: 230, amp: 0.6 };

const FIRE = "255 150 70";
const CYAN = "64 236 255";
const MAGENTA = "255 52 196";

function layer(w: number, h: number): CanvasRenderingContext2D | null {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c.getContext("2d");
}

export class FilmGlitch {
  private ctx: CanvasRenderingContext2D;
  private frame: CanvasRenderingContext2D;
  private red: CanvasRenderingContext2D;
  private cyan: CanvasRenderingContext2D;
  private tiny: CanvasRenderingContext2D;
  private noise: CanvasRenderingContext2D;
  private marks: CanvasRenderingContext2D[] = [];
  private w: number;
  private h: number;

  /** Null where the canvas cannot be drawn on: the film then plays as it is. */
  static create(canvas: HTMLCanvasElement, mark: string): FilmGlitch | null {
    try {
      const ctx = canvas.getContext("2d");
      const parts = [layer(canvas.width, canvas.height), layer(canvas.width, canvas.height), layer(canvas.width, canvas.height),
        layer(canvas.width / 8, canvas.height / 8), layer(256, 256)];
      if (!ctx || parts.some((p) => !p)) return null;
      return new FilmGlitch(ctx, parts as CanvasRenderingContext2D[], mark);
    } catch {
      return null;
    }
  }

  private constructor(ctx: CanvasRenderingContext2D, [frame, red, cyan, tiny, noise]: CanvasRenderingContext2D[], mark: string) {
    this.ctx = ctx;
    this.frame = frame!;
    this.red = red!;
    this.cyan = cyan!;
    this.tiny = tiny!;
    this.noise = noise!;
    this.w = ctx.canvas.width;
    this.h = ctx.canvas.height;
    const img = this.noise.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() < 0.5 ? 0 : 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    this.noise.putImageData(img, 0, 0);
    // The mark in white, cyan and magenta, half the picture wide.
    const art = new Image();
    art.onload = () => {
      const mw = Math.round(this.w * 0.5), mh = Math.round(mw * 216 / 834);
      for (const tint of ["255 255 255", CYAN, MAGENTA]) {
        const m = layer(mw, mh);
        if (!m) return;
        m.drawImage(art, 0, 0, mw, mh);
        m.globalCompositeOperation = "source-in";
        m.fillStyle = `rgb(${tint})`;
        m.fillRect(0, 0, mw, mh);
        this.marks.push(m);
      }
    };
    art.src = mark;
  }

  /** Draws one held frame of the picture breaking up `amp` hard. */
  draw(video: HTMLVideoElement, amp: number, mark: boolean): void {
    const { ctx, w, h } = this;
    const r = Math.random;
    const f = this.frame;
    f.globalCompositeOperation = "source-over";
    f.fillStyle = "#000";
    f.fillRect(0, 0, w, h);
    // The picture, rolled up or down a little now and then.
    if (video.readyState >= 2) {
      const roll = r() < 0.3 * amp ? Math.round((r() - 0.5) * h * 0.4 * amp) : 0;
      f.drawImage(video, 0, roll, w, h);
      if (roll) f.drawImage(video, 0, roll - Math.sign(roll) * h, w, h);
    }
    // Its channels torn apart.
    const split = Math.round((6 + r() * 30) * amp);
    for (const [c, tint] of [[this.red, "#f00"], [this.cyan, "#0ff"]] as const) {
      c.globalCompositeOperation = "source-over";
      c.drawImage(f.canvas, 0, 0);
      c.globalCompositeOperation = "multiply";
      c.fillStyle = tint;
      c.fillRect(0, 0, w, h);
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(this.red.canvas, split, 0);
    ctx.drawImage(this.cyan.canvas, -split, 0);
    ctx.globalCompositeOperation = "source-over";
    // Torn right across: a few broad slabs of it thrown far sideways, a line of cyan or magenta along each torn edge.
    const tears = amp > 0.55 ? 1 + Math.floor(r() * (1 + 2 * amp)) : 0;
    for (let i = 0; i < tears; i++) {
      const bh = Math.round(h * (0.1 + r() * 0.18));
      const y = Math.floor(r() * (h - bh));
      const dx = Math.round((r() < 0.5 ? -1 : 1) * (60 + r() * 160) * amp);
      ctx.drawImage(f.canvas, 0, y, w, bh, dx, y, w, bh);
      ctx.drawImage(f.canvas, 0, y, w, bh, dx - Math.sign(dx) * w, y, w, bh);
      ctx.fillStyle = `rgb(${r() < 0.5 ? CYAN : MAGENTA})`;
      ctx.fillRect(0, y, w, 2);
      ctx.fillRect(0, y + bh - 2, w, 2);
    }
    // Bands slipped sideways, some tinted or turned inside out.
    const bands = Math.round(2 + 8 * amp);
    for (let i = 0; i < bands; i++) {
      const bh = Math.round(6 + r() * (amp > 0.7 ? 84 : 48));
      const y = Math.floor(r() * (h - bh));
      const dx = Math.round((r() < 0.5 ? -1 : 1) * (16 + r() * 150) * amp);
      ctx.drawImage(f.canvas, 0, y, w, bh, dx, y, w, bh);
      ctx.drawImage(f.canvas, 0, y, w, bh, dx - Math.sign(dx) * w, y, w, bh);
      const kind = r();
      if (kind < 0.18) {
        ctx.globalCompositeOperation = "difference";
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, y, w, bh);
      } else if (kind < 0.42) {
        ctx.globalCompositeOperation = "screen";
        ctx.fillStyle = `rgb(${r() < 0.5 ? CYAN : MAGENTA} / 0.6)`;
        ctx.fillRect(0, y, w, bh);
      }
      ctx.globalCompositeOperation = "source-over";
    }
    // Blocks of it smeared across, coarsened, or blanked.
    const blocks = Math.round(14 * amp * amp);
    for (let i = 0; i < blocks; i++) {
      const bw = 8 * Math.round(3 + r() * 20), bh = 4 * Math.round(3 + r() * 14);
      const x = 8 * Math.floor(r() * (w - bw) / 8), y = 4 * Math.floor(r() * (h - bh) / 4);
      const kind = r();
      if (kind < 0.4) {
        ctx.drawImage(f.canvas, x + Math.floor(r() * bw), y, 1, bh, x, y, bw, bh);
      } else if (kind < 0.7) {
        const t = this.tiny;
        t.imageSmoothingEnabled = false;
        ctx.imageSmoothingEnabled = false;
        const tw = Math.max(1, bw / 8), th = Math.max(1, bh / 8);
        t.drawImage(f.canvas, x, y, bw, bh, 0, 0, tw, th);
        ctx.drawImage(t.canvas, 0, 0, tw, th, x, y, bw, bh);
        ctx.imageSmoothingEnabled = true;
      } else {
        const tint = [FIRE, CYAN, MAGENTA, "0 0 0"][Math.floor(r() * 4)];
        ctx.globalCompositeOperation = tint === "0 0 0" ? "source-over" : "screen";
        ctx.fillStyle = `rgb(${tint} / ${tint === "0 0 0" ? 1 : 0.75})`;
        ctx.fillRect(x, y, bw, bh);
        ctx.globalCompositeOperation = "source-over";
      }
    }
    // The mark coming through the static.
    if (mark && this.marks.length === 3) {
      const [white, cyan, magenta] = this.marks as [CanvasRenderingContext2D, CanvasRenderingContext2D, CanvasRenderingContext2D];
      const mw = white.canvas.width, mh = white.canvas.height;
      const x = Math.round((w - mw) / 2 + (r() - 0.5) * 24 * amp), y = Math.round((h - mh) / 2 + (r() - 0.5) * 12 * amp);
      const s = Math.round(4 + 10 * amp);
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = 0.85;
      ctx.drawImage(cyan.canvas, x - s, y);
      ctx.drawImage(magenta.canvas, x + s, y);
      ctx.globalAlpha = 1;
      const cut = Math.floor(mh * (0.3 + r() * 0.4)), dx = Math.round((r() - 0.5) * 40 * amp);
      ctx.drawImage(white.canvas, 0, 0, mw, cut, x, y, mw, cut);
      ctx.drawImage(white.canvas, 0, cut, mw, mh - cut, x + dx, y + cut, mw, mh - cut);
      ctx.globalCompositeOperation = "source-over";
    }
    // Static and scan lines.
    ctx.globalCompositeOperation = "overlay";
    ctx.globalAlpha = 0.18 + 0.32 * amp;
    const nx = Math.floor(r() * 256), ny = Math.floor(r() * 256);
    for (let y = -ny; y < h; y += 256) for (let x = -nx; x < w; x += 256) ctx.drawImage(this.noise.canvas, x, y);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.22 * amp;
    ctx.fillStyle = "#000";
    for (let y = Math.floor(r() * 3); y < h; y += 3) ctx.fillRect(0, y, w, 1);
    ctx.globalAlpha = 1;
    // At its worst, now and then the whole frame turned inside out.
    if (amp > 0.75 && r() < 0.22) {
      ctx.globalCompositeOperation = "difference";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "source-over";
    }
  }
}
