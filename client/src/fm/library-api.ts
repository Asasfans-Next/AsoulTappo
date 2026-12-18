import { ApiError, apiErrorFields, FmUnavailableError, jsonRequest } from "./api-core";
import { AuthChangedError, getAuthState, libraryBase, libraryToken } from "./account";

export { setFmLibraryAccess, AuthChangedError } from "./account";

export const FM_SYNC_MAX_OPS = 100;
export const FM_RECENT_MAX = 200;
export interface FmFavoriteDTO { performanceId: string; addedAt: number }
export interface FmRecentDTO { performanceId: string; playedAt: number }
export interface FmFavoritesResponse { items: FmFavoriteDTO[] }
export interface FmFavoriteOp { op: "add" | "remove"; performanceId: string }
export interface FmRecentResponse { items: FmRecentDTO[]; historyEnabled: boolean }
export interface FmRecentRecordResponse { recorded: boolean }
export interface FmPreferencesDTO { historyEnabled: boolean }
/** Catalog ids such as `sweep:BV…:p1:1848000`: the same characters and length as listening together takes (radio/listen.ts). */
export const isFmPerformanceId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,127}$/.test(value);

async function call<T>(path: string, fallback: string, init?: RequestInit): Promise<T> {
  const base = libraryBase();
  const token = libraryToken();
  if (!base) throw new FmUnavailableError();
  if (!token) throw new AuthChangedError();
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  try {
    // The base is the server's mainApi (MAIN_API_URL, e.g. https://len5010.top/dynamics/api), which already ends at
    // the main site's /api: the web radio's /api/fm/x is <base>/fm/x here.
    const response = await fetch(`${base}/fm${path}`, { ...init, headers, credentials: "omit" });
    if (token !== libraryToken()) throw new AuthChangedError();
    if (!response.ok) {
      const { message, code } = response.status === 409 ? apiErrorFields(await response.json()) : {};
      throw new ApiError(message ?? `${fallback}（HTTP ${response.status}）`, response.status, code);
    }
    return await response.json() as T;
  } finally {
    // The account can change while the body is being read.
    if (token !== libraryToken()) throw new AuthChangedError();
  }
}

export function fetchAccountFavorites(): Promise<FmFavoritesResponse> {
  return call("/favorites", "收藏读取失败", { cache: "no-store" });
}

export async function syncAccountFavorites(ops: readonly FmFavoriteOp[]): Promise<void> {
  await call("/favorites/sync", "收藏保存失败", jsonRequest("POST", { ops }));
}

export function fetchRecentPlays(): Promise<FmRecentResponse> {
  return call("/recent", "最近播放读取失败", { cache: "no-store" });
}

export function recordRecentPlay(performanceId: string): Promise<FmRecentRecordResponse> {
  return call("/recent", "最近播放记录失败", jsonRequest("POST", { performanceId }));
}

export async function deleteRecentPlay(performanceId: string): Promise<void> {
  await call(`/recent/${encodeURIComponent(performanceId)}`, "删除失败", { method: "DELETE" });
}

export async function clearRecentPlays(): Promise<void> {
  await call("/recent", "清空失败", { method: "DELETE" });
}

export function saveFmPreferences(preferences: FmPreferencesDTO): Promise<FmPreferencesDTO> {
  return call("/preferences", "设置保存失败", jsonRequest("PUT", preferences));
}

export interface PlaylistSummary {
  id: string; name: string; revision: number; count: number; firstId: string | null; shared: boolean;
}
export interface SharedList { name: string; revision: number; performanceIds: string[] }
export interface PersonalList extends SharedList { id: string; shared: boolean }

function checkPlaylistOwner(owner: string) {
  if (!owner || getAuthState().user?.id !== owner) throw new AuthChangedError();
}
function personalPath(owner: string, id: string) {
  checkPlaylistOwner(owner);
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw new Error("歌单编号无效");
  return `/playlists/${id}`;
}

// The desk checks the opaque account number from the panel before attaching its session.
export const playlistOps = {
  listPersonal(owner: string) {
    checkPlaylistOwner(owner);
    return call<{items: PlaylistSummary[]}>("/playlists", "歌单读取失败", { cache: "no-store" });
  },
  getPersonal(owner: string, id: string) {
    return call<PersonalList>(personalPath(owner, id), "歌单读取失败", { cache: "no-store" });
  },
  savePersonal(owner: string, id: string, name: string, performanceIds: string[], baseRevision: number) {
    return call<PersonalList>(personalPath(owner, id), "歌单保存失败",
      jsonRequest("PUT", { name: name.trim(), performanceIds, baseRevision }));
  },
  removePersonal(owner: string, id: string, revision: number) {
    return call<{ok: true}>(`${personalPath(owner,id)}?revision=${Number(revision)}`, "歌单删除失败", { method: "DELETE" });
  },
  sharePersonal(owner: string, id: string, action: "enable" | "reset" | "disable") {
    return call<{token: string | null}>(`${personalPath(owner,id)}/share${action === "reset" ? "?reset=1" : ""}`,
      "分享设置失败", { method: action === "disable" ? "DELETE" : "POST" });
  },
  async resolvePersonal(token: string) {
    const base = libraryBase();
    if (!base) throw new FmUnavailableError();
    const res = await fetch(`${base}/fm/shares/resolve`, jsonRequest("POST", { token }, { credentials: "omit", cache: "no-store" }));
    if (!res.ok) throw new Error(res.status === 404 ? "分享已关闭或歌单已删除" : "分享读取失败");
    return await res.json() as SharedList;
  },
  copyPersonal(owner: string, token: string, revision: number, id: string, name: string) {
    checkPlaylistOwner(owner);
    return call<PersonalList>("/shares/copy", "另存失败", jsonRequest("POST", { token, revision, id, name }));
  },
};
