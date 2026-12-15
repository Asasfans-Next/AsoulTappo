import type { FmRecentDTO } from "./library-api";
import type { PerformanceDTO } from "./asfm";

export interface RecentTrack {
  track: PerformanceDTO;
  playedAt: number;
  storedIds: string[];
}

export interface RecentGroup {
  label: "今天" | "昨天" | "更早";
  tracks: PerformanceDTO[];
}

export function resolveRecentTracks(
  items: readonly FmRecentDTO[],
  found: Readonly<Record<string, PerformanceDTO | null>>,
): RecentTrack[] {
  const tracks = new Map<string, RecentTrack>();
  for (const item of items) {
    const track = found[item.performanceId];
    if (!track) continue;
    const existing = tracks.get(track.id);
    if (existing) existing.storedIds.push(item.performanceId);
    else tracks.set(track.id, { track, playedAt: item.playedAt, storedIds: [item.performanceId] });
  }
  return [...tracks.values()];
}

export function groupRecentTracks(tracks: readonly RecentTrack[], now: number): RecentGroup[] {
  const beijingDay = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
  const today = beijingDay(now);
  const yesterday = beijingDay(now - 86_400_000);
  const groups: RecentGroup[] = [
    { label: "今天", tracks: [] },
    { label: "昨天", tracks: [] },
    { label: "更早", tracks: [] },
  ];
  for (const { track, playedAt } of tracks) {
    const day = beijingDay(playedAt);
    groups[day >= today ? 0 : day === yesterday ? 1 : 2]!.tracks.push(track);
  }
  return groups.filter((group) => group.tracks.length > 0);
}
