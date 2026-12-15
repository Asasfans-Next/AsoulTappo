import { computed, ref, shallowRef, watch, type Ref } from "vue";
import { lookupSongs } from "../fm/api";
import type { PerformanceDTO } from "../fm/asfm";
import type { FmRecentDTO } from "../fm/library-api";
import { resolveRecentTracks } from "../fm/recent-tracks";

// Resolve only new IDs. The mirror may publish another snapshot of the same history during a lookup.
export function useRecentLookup(items: Ref<readonly FmRecentDTO[]>, epoch: Ref<number>) {
  const found = shallowRef<Record<string, PerformanceDTO | null>>({});
  const failed = ref(false);
  const pending = ref(false);
  const attempt = ref(0);
  const ids = computed(() => items.value.map(({ performanceId }) => performanceId).join(","));
  watch([epoch, ids, attempt], async ([account], [previous], cleanup) => {
    if (account !== previous) found.value = {};
    const missing = items.value.map(({ performanceId }) => performanceId).filter((id) => !Object.hasOwn(found.value, id));
    failed.value = false;
    pending.value = missing.length > 0;
    if (!missing.length) return;
    const controller = new AbortController();
    cleanup(() => controller.abort());
    try {
      const { performances } = await lookupSongs(missing, { signal: controller.signal });
      if (controller.signal.aborted) return;
      found.value = { ...found.value, ...Object.fromEntries(missing.map((id) => [id, performances[id] ?? null])) };
    } catch {
      if (!controller.signal.aborted) failed.value = true;
    } finally {
      if (!controller.signal.aborted) pending.value = false;
    }
  }, { immediate: true });

  const tracks = computed(() => resolveRecentTracks(items.value, found.value));
  const storedIds = computed(() => new Map(tracks.value.map(({ track, storedIds }) => [track.id, storedIds])));
  return { tracks, storedIds, failed, pending, retry: () => { attempt.value++; } };
}
