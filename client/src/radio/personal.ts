import { shallowRef, ref } from "vue";
import { fmWebUrl, lookupSongs } from "../fm/api";
import type { SongsLookupResponse } from "../fm/asfm";
import type { TrackListItem } from "./trackText";

export const playlistDialog = shallowRef<{ ids: string[]; scope: string } | "link" | null>(null);
export const libraryRevision = ref(0);
export const changedList = ref("");
export function listChanged(id: string) {
  changedList.value = id;
  libraryRevision.value++;
}
export function addTracks(tracks: readonly {id: string}[], scope = "已选演唱") {
  playlistDialog.value = { ids: [...new Set(tracks.map(track => track.id))], scope };
}
export function validListName(name: string) {
  return !!name.trim() && [...name.trim()].length <= 40 && !/[\0\r\n]/.test(name);
}
export function parsePlaylistUrl(input: string) {
  try {
    const link = new URL(input.trim());
    const root = new URL(fmWebUrl("/fm"));
    if (link.origin !== root.origin || link.username || link.password) return;
    if (link.pathname === root.pathname + "/share" && /^#[a-f0-9]{64}$/.test(link.hash)) {
      return { kind: "shared", id: link.hash.slice(1) } as const;
    }
    const prefix = root.pathname + "/playlists/";
    const id = decodeURIComponent(link.pathname.slice(prefix.length));
    if (link.pathname.startsWith(prefix) && id && !id.includes("/") && id !== "." && id !== "..") {
      return { kind: "playlist", id } as const;
    }
  } catch { return; }
}
export function orderedSongs(ids: string[], data: SongsLookupResponse): TrackListItem[] {
  const seen = new Set<string>();
  const rows: TrackListItem[] = [];
  for (const id of ids) {
    const track = Object.hasOwn(data.performances, id) ? data.performances[id] : undefined;
    const removed = Object.hasOwn(data.removed, id) ? data.removed[id] : undefined;
    const item = track ?? removed ?? { id, title: id, members: [], date: "", reasonCode: "unclassified" as const, reason: "暂不可用" };
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    rows.push(item);
  }
  return rows;
}
export async function resolveSongs(ids: string[], signal?: AbortSignal) {
  const data: SongsLookupResponse = { performances: {}, removed: {} };
  for (let i = 0; i < ids.length;) {
    let end = i, size = 0;
    while (end < ids.length && size + encodeURIComponent(ids[end]!).length + 5 <= 7200) {
      size += encodeURIComponent(ids[end++]!).length + 5;
    }
    const chunk = await lookupSongs(ids.slice(i, end), { signal });
    Object.assign(data.performances, chunk.performances);
    Object.assign(data.removed, chunk.removed);
    i = end;
  }
  return orderedSongs(ids, data);
}
export const listError = (e: unknown) => e instanceof Error ? e.message : "歌单请求失败，请重试";
