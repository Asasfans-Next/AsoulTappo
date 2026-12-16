import { ApiError, apiErrorFields, FmUnavailableError, jsonRequest } from "./api-core";
import { AuthChangedError, libraryBase, libraryToken } from "./account";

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
