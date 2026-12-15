import type { PerformanceDTO } from "./asfm";
import { lookupSongs } from "./api";
import { applyQueueSnapshots, playerState } from "./player-store";

const LOOKUP_CHUNK = 200;
let started = false;

export async function refreshStoredSnapshots(signal?: AbortSignal): Promise<void> {
  if (started) return;
  const ids = [...new Set(playerState.queue.map(({ id }) => id))];
  if (!ids.length) return;
  started = true;
  const fresh: Record<string, PerformanceDTO> = {};
  try {
    for (let start = 0; start < ids.length; start += LOOKUP_CHUNK) {
      Object.assign(fresh, (await lookupSongs(ids.slice(start, start + LOOKUP_CHUNK), { signal })).performances);
    }
  } catch (error) {
    if (signal?.aborted) {
      started = false;
      return;
    }
    console.warn("刷新电台播放队列的演唱快照失败", error);
    return;
  }
  if (!signal?.aborted) applyQueueSnapshots(fresh);
}
