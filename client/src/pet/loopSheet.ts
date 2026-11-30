import { onScopeDispose, watch, type Ref } from "vue";
import type { FormLoopSpec } from "../characters";
import { reducedMotion } from "../stores/theme";

/** Transparent pixels after each cell's right and bottom edges in formLoop.webp (scripts/make_form_loop.py). */
export const LOOP_GAP = 4;

export function loopGrid(loop: FormLoopSpec): { cols: number; rows: number } {
  const cols = Math.max(1, Math.min(loop.frames, loop.cols ?? loop.frames));
  return { cols, rows: Math.ceil(loop.frames / cols) };
}

/**
 * Inline size of the `<img>` inside `.loop` when packed in multiple rows (`cols < frames`): each cell is `cw × ch`
 * plus `LOOP_GAP` on its right and bottom, while `.loop` itself is one `cw × ch` window. One-row strips keep
 * `height: 100%` and let the image's aspect ratio size its width.
 */
export function loopImgStyle(loop: FormLoopSpec | null | undefined): Record<string, string> | undefined {
  if (!loop?.cell) return undefined;
  const { cols, rows } = loopGrid(loop);
  if (rows <= 1) return undefined;
  const [cw, ch] = loop.cell;
  return {
    width: `${((cols * (cw + LOOP_GAP)) / cw) * 100}%`,
    height: `${((rows * (ch + LOOP_GAP)) / ch) * 100}%`,
  };
}

/**
 * Discrete Web Animations keyframes stepping frame by frame across a `cols × rows` sprite sheet. Each of the `frames`
 * frames holds for `1 / frames` of the cycle (`steps(1, end)`), running on the compositor thread with
 * `iterations: Infinity` so `activity.ts` and `partnerLoops.ts` pause and resume it like any endless CSS animation.
 */
export function loopKeyframes(loop: FormLoopSpec): Keyframe[] {
  const { cols, rows } = loopGrid(loop);
  const at = (i: number) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return `translate(${-((col / cols) * 100)}%, ${-((row / rows) * 100)}%)`;
  };
  const out: Keyframe[] = Array.from({ length: loop.frames }, (_, i) => ({
    offset: i / loop.frames,
    transform: at(i),
    easing: "steps(1, end)",
  }));
  out.push({ offset: 1, transform: at(0) });
  return out;
}

/** Plays a multi-row `formLoop` sheet on [el] while [enabled]. */
export function useSheetLoop(
  el: Ref<(HTMLElement & { animate?: Element["animate"] }) | undefined>,
  loop: () => FormLoopSpec | null | undefined,
  enabled: () => boolean,
): void {
  let running: Animation | undefined;
  const stop = () => {
    running?.cancel();
    running = undefined;
  };
  watch([el, loop, enabled, reducedMotion], () => {
    stop();
    const node = el.value;
    const spec = loop();
    if (!enabled() || reducedMotion.value || !node?.animate || !spec?.cell || loopGrid(spec).rows <= 1) return;
    running = node.animate(loopKeyframes(spec), { duration: spec.frames * spec.ms, iterations: Infinity });
  }, { immediate: true, flush: "post" });
  onScopeDispose(stop);
}
