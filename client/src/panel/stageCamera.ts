// Where a series' stage clip lies (characters.ts `stage`): over the whole panel as its film, then cut by a camera on
// the left of the pool's stage. The camera (stage.json, docs/assets/aulos-pv/stage_path.py) says for each frame where
// across the clip the member followed stands; the window is as tall as the clip and as wide as the stage lets it be,
// with her at `at` of its width (the stage fades the clip's right side out). The intro (the logo) is framed wide.

export interface StageCamera {
  fps: number;
  /** The clip's size, in its own pixels. */
  width: number;
  height: number;
  /** Where across the window the member followed stands, as a part of its width. */
  at: number;
  /** Until `end` seconds the logo: the window keeps `span` pixels across in view, with the logo's middle `x` at `at`. */
  intro: { end: number; x: number; span: number; at: number };
  /** The member followed, frame by frame: where she stands across the clip. */
  x: number[];
}

export interface Rect { x: number; y: number; w: number; h: number }
/** The clip's top left corner and its scale. */
export interface Place { x: number; y: number; k: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where the member followed stands at `t` seconds, between the two frames around it. */
export function subjectAt(cam: StageCamera, t: number): number {
  if (t < cam.intro.end || !cam.x.length) return cam.intro.x;
  const f = clamp(t * cam.fps, 0, cam.x.length - 1);
  const i = Math.floor(f), a = cam.x[i]!, b = cam.x[Math.min(i + 1, cam.x.length - 1)]!;
  return a + (b - a) * (f - i);
}

/** The clip placed for `box` to show the camera's window at `t` seconds. */
export function cropPlace(cam: StageCamera, t: number, box: Rect): Place {
  const intro = t < cam.intro.end;
  const k = intro ? Math.min(box.h / cam.height, box.w / cam.intro.span) : box.h / cam.height;
  const w = box.w / k;
  const at = intro ? cam.intro.at : cam.at;
  const left = w >= cam.width ? (cam.width - w) / 2 : clamp(subjectAt(cam, t) - at * w, 0, cam.width - w);
  return { x: box.x - left * k, y: box.y + (box.h - cam.height * k) / 2, k };
}

/** The whole clip in `box`, as large as it fits, in its middle. */
export function fitPlace(cam: StageCamera, box: Rect): Place {
  const k = Math.min(box.w / cam.width, box.h / cam.height);
  return { x: box.x + (box.w - cam.width * k) / 2, y: box.y + (box.h - cam.height * k) / 2, k };
}

/** Part way from `a` to `b`: its edges move evenly. */
export function mixPlace(a: Place, b: Place, p: number): Place {
  return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, k: a.k + (b.k - a.k) * p };
}

export function mixRect(a: Rect, b: Rect, p: number): Rect {
  return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, w: a.w + (b.w - a.w) * p, h: a.h + (b.h - a.h) * p };
}

/** Ease in and out (cubic). */
export const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
