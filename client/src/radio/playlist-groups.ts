import type { PlaylistSummaryDTO } from "../fm/asfm";

export function groupPlaylists(playlists: readonly PlaylistSummaryDTO[]) {
  const groups = new Map<string, PlaylistSummaryDTO[]>();
  for (const playlist of playlists) {
    const group = groups.get(playlist.category);
    if (group) group.push(playlist);
    else groups.set(playlist.category, [playlist]);
  }
  return Array.from(groups, ([category, items]) => ({ category, items }));
}

export function searchPlaylists(playlists: readonly PlaylistSummaryDTO[], query: string) {
  const needle = query.trim().toLocaleLowerCase("zh-CN");
  if (!needle) return playlists;
  return playlists.filter(playlist =>
    [playlist.title, playlist.description, playlist.category].some(text => text.toLocaleLowerCase("zh-CN").includes(needle)),
  );
}

/** Choose the unit before rounding the minutes. */
export function playlistDuration(ms: number): string {
  if (ms >= 3_600_000) {
    const minutes = Math.round(ms / 60_000);
    return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
  }
  if (ms > 0 && ms < 60_000) return "不足 1 分钟";
  return `${Math.min(59, Math.round(ms / 60_000))} 分钟`;
}
