// Geometry for folding the check-in stage into the small calendar and opening it back out (CheckinStage.vue).

/** The fold into the small calendar. From CLEAR_AT into it the coral and the white clear off, showing the calendar under
 *  them; they are gone CLEAR_MS after the fold. */
export const FOLD_MS = 640;
export const CLEAR_AT = 400;
export const CLEAR_MS = 80;
/** The stage opening back out of the small calendar. */
export const UNFOLD_MS = 560;

/** A box in an element's own coordinates: from its top left corner, in CSS px. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The small calendar the stage folds into: its coral head, its sheet, and each day's square by date (YYYY-MM-DD). */
export interface FoldTarget {
  head: Element;
  sheet: Element;
  cells: Map<string, Element>;
}

/** Where `el` is inside `root`, as drawn now. */
export function boxIn(el: Element, root: Element): Box {
  const b = el.getBoundingClientRect();
  const o = root.getBoundingClientRect();
  return { x: b.left - o.left, y: b.top - o.top, w: b.width, h: b.height };
}

/** A clip-path that leaves only `box` of a layer `w` × `h`, its corners rounded by `round`. */
export function insetOf(box: Box, w: number, h: number, round: string): string {
  const px = (n: number) => `${Math.round(n * 100) / 100}px`;
  return `inset(${px(box.y)} ${px(w - box.x - box.w)} ${px(h - box.y - box.h)} ${px(box.x)} round ${round})`;
}

/** The move that sets `from` on `to` centre to centre, scaled evenly so it fits inside `to`. */
export function flight(from: Box, to: Box): { dx: number; dy: number; s: number } {
  return {
    dx: to.x + to.w / 2 - (from.x + from.w / 2),
    dy: to.y + to.h / 2 - (from.y + from.h / 2),
    s: from.w && from.h ? Math.min(to.w / from.w, to.h / from.h) : 1,
  };
}
