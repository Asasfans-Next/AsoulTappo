// A track's video in the system browser, as the web radio's video window would play it: its replay at the point the
// song starts, or the clip it was cut from. The radio pauses meanwhile.
import { openLiveLink } from "../composables/tauri";
import type { PerformanceDTO } from "../fm/asfm";
import { performanceVideoBvid, selectPrimaryReplayAnchor } from "../fm/player-store";
import { fm } from "./remote";
import { biliVideoUrl } from "./trackText";

/** Where [perf]'s video is: its replay first when [preferReplay] and there is one, else its clip, else its replay. */
export function trackVideoUrl(perf: PerformanceDTO, preferReplay = false): string | null {
  const anchor = selectPrimaryReplayAnchor(perf);
  const hasReplay = Boolean(anchor || perf.replayBvid);
  const clip = performanceVideoBvid(perf);
  if (preferReplay ? hasReplay : !clip && hasReplay) {
    if (anchor) {
      const page = Number.isInteger(anchor.targetPage) && anchor.targetPage > 0 ? anchor.targetPage : 1;
      const start = Number.isFinite(anchor.targetStartMs) && anchor.targetStartMs >= 0 ? anchor.targetStartMs / 1000 : 0;
      return biliVideoUrl(anchor.targetBvid, page, start);
    }
    return perf.replayBvid ? biliVideoUrl(perf.replayBvid) : null;
  }
  if (!clip) return null;
  const same = clip === perf.biliBvid;
  const page = same && Number.isInteger(perf.biliPage) && perf.biliPage > 0 ? perf.biliPage : 1;
  const start = same && Number.isFinite(perf.biliStartSec) && perf.biliStartSec >= 0 ? perf.biliStartSec : 0;
  return biliVideoUrl(clip, page, start);
}

export function openTrackVideo(perf: PerformanceDTO, preferReplay = false): void {
  const url = trackVideoUrl(perf, preferReplay);
  if (!url) return;
  void fm("pause");
  void openLiveLink(url);
}
