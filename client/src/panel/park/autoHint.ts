// 连连看's free hint: a board left without a pair taken for a while shows one linked pair, as the hint key does,
// without using up the hints the key counts.
import { onScopeDispose, watch } from "vue";

/** How long the board waits, taking presses and in sight, before a pair lights up. */
export const AUTO_HINT_MS = 10_000;

/**
 * Calls [show] once [waiting] has stayed true for AUTO_HINT_MS with [progress] unchanged. A change of either starts
 * the wait over; [waiting] going false (out of sight, a shuffle, a hint on show) stops it.
 */
export function useAutoHint(waiting: () => boolean, progress: () => unknown, show: () => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  watch(() => [waiting(), progress()] as const, ([on]) => {
    stop();
    if (on) timer = setTimeout(() => {
      timer = undefined;
      show();
    }, AUTO_HINT_MS);
  }, { immediate: true });
  onScopeDispose(stop);
}
