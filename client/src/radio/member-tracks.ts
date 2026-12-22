import type { MemberWorkSummaryDTO, PerformanceDTO } from "../fm/asfm";

export function memberTopTrackIds(works: readonly MemberWorkSummaryDTO[]) {
  return works.slice(0, 20).map(work => work.memberPreferredPerformanceId ?? work.memberLatestPerformanceId);
}

/** Restore the work ranking after lookup. Several old IDs can resolve to the same performance. */
export function memberTopTracks(ids: readonly string[], performances: Readonly<Record<string, PerformanceDTO>>) {
  const tracks = new Map<string, PerformanceDTO>();
  for (const id of ids) {
    const performance = performances[id];
    if (performance) tracks.set(performance.id, performance);
  }
  return [...tracks.values()];
}
