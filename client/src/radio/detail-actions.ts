import { fmWebUrl } from "../fm/api";
import { isPerformanceAudioPlayable, type PerformanceDTO } from "../fm/asfm";
import { shuffleArray } from "../fm/songs-state";
import { fm } from "./remote";

export async function copyRadioLink(path: string) {
  try {
    await navigator.clipboard.writeText(fmWebUrl(path));
    void fm("notify", "链接已复制");
  } catch {
    void fm("notify", "复制链接失败，请重试");
  }
}

export function detailQueue(items: readonly PerformanceDTO[], replay: boolean, shuffle: boolean) {
  const tracks = replay ? items : items.filter(isPerformanceAudioPlayable);
  const queue = shuffle ? shuffleArray(tracks) : tracks;
  return { queue, first: queue.findIndex(isPerformanceAudioPlayable) };
}
