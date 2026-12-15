import { isPerformanceAudioPlayable } from "../fm/asfm";
import type { FavoriteTrack } from "../fm/favorites-store";
import { isLiveTrack } from "./trackText";

export type FavoriteOrder = "added" | "date";

// The store supplies newest additions first. Equal performance dates keep that order.
export function orderedFavoriteTracks(tracks: readonly FavoriteTrack[], order: FavoriteOrder, newestFirst: boolean): FavoriteTrack[] {
  const result = [...tracks];
  if (order === "date") {
    return result.sort((a, b) => newestFirst ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date));
  }
  return newestFirst ? result : result.reverse();
}

export function playableFavorites(tracks: readonly FavoriteTrack[]) {
  return tracks.filter(isLiveTrack).filter(isPerformanceAudioPlayable);
}
