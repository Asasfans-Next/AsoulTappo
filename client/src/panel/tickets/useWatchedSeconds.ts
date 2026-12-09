// The seconds a broadcast's ticket has by now, counted on each second from the folder's last read (stores/tickets.ts
// watchedBy). Shared by the schedule's card (LiveTicketCard.vue) and the folder's ticket being watched (WatchingTicket.vue).
import { computed, onBeforeUnmount, ref, watch, type ComputedRef } from "vue";
import { watchedBy, type TicketProgress } from "../../stores/tickets";

/**
 * [progress] is the broadcast's progress while it is on, else nothing; [endSec] its end; the count ticks only while
 * [active]. Once full it stays full until the progress goes, even if a read in between has the server a few seconds
 * behind.
 */
export function useWatchedSeconds(
  progress: () => TicketProgress | null | undefined,
  endSec: () => number | null | undefined,
  active: () => boolean,
): ComputedRef<number> {
  const nowMs = ref(Date.now());
  const reachedFull = ref(false);
  const seconds = computed(() => {
    const p = progress();
    if (!p) return 0;
    if (reachedFull.value) return p.required;
    return watchedBy(p.watched, p.readAt, nowMs.value, p.required, endSec());
  });
  watch(() => [!!progress(), seconds.value >= (progress()?.required ?? Infinity)] as const, ([on, full]) => {
    if (!on) reachedFull.value = false;
    else if (full) reachedFull.value = true;
  });

  let tick: ReturnType<typeof setInterval> | undefined;
  watch(() => !!progress() && active() && seconds.value < progress()!.required, (on) => {
    clearInterval(tick);
    tick = undefined;
    if (!on) return;
    nowMs.value = Date.now();
    tick = setInterval(() => { nowMs.value = Date.now(); }, 1000);
  }, { immediate: true });
  onBeforeUnmount(() => clearInterval(tick));
  return seconds;
}
