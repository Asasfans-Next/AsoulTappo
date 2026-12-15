import { onScopeDispose, ref, shallowRef } from "vue";
import { fetchSongPicks } from "../fm/api";
import type { PerformanceDTO, SongGenre, SongMood, SongPicksQueryParams } from "../fm/asfm";
import type { SongsPreset } from "./nav";

export type HomePick =
  | { kind: "featured" }
  | { kind: "genre"; value: SongGenre }
  | { kind: "mood"; value: SongMood };

export const FEATURED: HomePick = { kind: "featured" };
export const PICK_LIMIT = 12;

export function pickTitle(pick: HomePick): string {
  if (pick.kind === "featured") return "精选";
  return pick.kind === "genre" ? pick.value : `情绪 · ${pick.value}`;
}

export function pickQuery(pick: HomePick, batch: number): SongPicksQueryParams {
  const params: SongPicksQueryParams = { batch, limit: PICK_LIMIT };
  if (pick.kind === "mood") params.mood = pick.value;
  if (pick.kind === "genre") params.genre = pick.value;
  return params;
}

export function pickPreset(pick: HomePick): SongsPreset {
  return pick.kind === "featured" ? { playable: true, sort: "hot" } : { playable: true, [pick.kind]: pick.value };
}

// Keep just the last successful batch per filter. Retry uses the attempted batch even after a failed shuffle.
export function usePicks() {
  const batches = new Map<string, { batch: number; items: PerformanceDTO[] }>();
  const pick = shallowRef<HomePick>(FEATURED);
  const items = shallowRef<PerformanceDTO[]>([]);
  const status = ref<"loading" | "ready" | "failed">("loading");
  let request: AbortController | undefined;
  let attempted = 0;
  onScopeDispose(() => request?.abort());

  async function load(batch: number) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    attempted = batch;
    status.value = "loading";
    const target = pick.value;
    try {
      const page = await fetchSongPicks(pickQuery(target, batch), { signal: controller.signal });
      if (controller.signal.aborted) return;
      batches.set(pickTitle(target), { batch, items: page.items });
      items.value = page.items;
      status.value = "ready";
    } catch {
      if (!controller.signal.aborted) status.value = "failed";
    }
  }

  function choose(target: HomePick) {
    request?.abort();
    pick.value = target;
    const cached = batches.get(pickTitle(target));
    if (!cached) return load(0);
    items.value = cached.items;
    status.value = "ready";
  }

  function shuffle() {
    const current = batches.get(pickTitle(pick.value));
    if (current && current.items.length >= PICK_LIMIT && status.value === "ready") return load(current.batch + 1);
  }

  return { pick, items, status, choose, shuffle, retry: () => load(attempted) };
}
