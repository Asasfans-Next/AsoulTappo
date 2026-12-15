// The web accessors are refs into favoritesState. favoriteIds is a derived set.
import { computed, reactive, toRefs } from "vue";
import { ApiError, assert, isJsonObject } from "./api-core";
import { AuthChangedError, currentFmAccount, type AuthState } from "./account";
import {
  fetchAccountFavorites, FM_SYNC_MAX_OPS, isFmPerformanceId, syncAccountFavorites,
  type FmFavoriteDTO, type FmFavoriteOp,
} from "./library-api";
import { fmNotify, type FmNoticeAction } from "./notify";
import { lookupSongs } from "./api";
import type { PerformanceDTO, PerformanceRemovalDTO, SongsLookupResponse } from "./asfm";

export const FAVORITES_STORAGE_KEY = "asoultappo.fm.favorites.v1";
const LOOKUP_CHUNK = 200;

export type FavoriteTrack = PerformanceDTO | PerformanceRemovalDTO;

export type FavoritesSource = "pending" | "guest" | "account";

export interface FavoritesStatus {
  source: FavoritesSource;
  loaded: boolean;
  error: string | null;
}

export interface MergeResult {
  merged: number;
  skipped: number;
}

export interface FavoritesStoreDeps {
  storage: () => Pick<Storage, "getItem" | "setItem"> | null;
  currentAccount: () => Promise<string | null>;
  fetchFavorites: () => Promise<unknown>;
  syncFavorites: (ops: readonly FmFavoriteOp[]) => Promise<void>;
  lookup: (ids: readonly string[]) => Promise<SongsLookupResponse>;
  notify: (message: string, action?: FmNoticeAction) => void;
  now: () => number;
}

interface TimedOp extends FmFavoriteOp { addedAt: number }

type Change =
  | { op: "add"; performanceId: string; addedAt: number }
  | { op: "removeTrack"; trackId: string };

const PENDING_STATUS: FavoritesStatus = { source: "pending", loaded: false, error: null };

function isFavoriteItem(value: unknown): value is PerformanceDTO {
  return isJsonObject(value) && typeof value.id === "string" && value.id.length > 0
    && typeof value.title === "string" && Array.isArray(value.members);
}

function isFavoriteEntry(value: unknown): value is FmFavoriteDTO {
  return isJsonObject(value) && isFmPerformanceId(value.performanceId)
    && typeof value.addedAt === "number" && Number.isSafeInteger(value.addedAt);
}

function parseAccountFavorites(body: unknown): FmFavoriteDTO[] {
  if (!isJsonObject(body) || !Array.isArray(body.items) || !body.items.every(isFavoriteEntry)) {
    throw new Error("账号收藏接口返回的数据格式不对");
  }
  return body.items.map(({ performanceId, addedAt }) => ({ performanceId, addedAt })).sort((a, b) => b.addedAt - a.addedAt);
}

function applyOps(entries: readonly FmFavoriteDTO[], ops: readonly TimedOp[]): FmFavoriteDTO[] {
  let next = [...entries];
  for (const op of ops) {
    const present = next.some((entry) => entry.performanceId === op.performanceId);
    if (op.op === "add" && !present) next = [{ performanceId: op.performanceId, addedAt: op.addedAt }, ...next];
    if (op.op === "remove" && present) next = next.filter((entry) => entry.performanceId !== op.performanceId);
  }
  return next;
}

const withoutTimes = (ops: readonly TimedOp[]): FmFavoriteOp[] => ops.map(({ op, performanceId }) => ({ op, performanceId }));

function replaceSnapshots(items: PerformanceDTO[], fresh: Readonly<Record<string, PerformanceDTO>>): PerformanceDTO[] {
  const seen = new Set<string>();
  const next: PerformanceDTO[] = [];
  let changed = false;
  for (const item of items) {
    const current = fresh[item.id] ?? item;
    if (current !== item) changed = true;
    if (seen.has(current.id)) {
      changed = true;
      continue;
    }
    seen.add(current.id);
    next.push(current);
  }
  return changed ? next : items;
}

function failureMessage(error: unknown, action: string): string {
  if (error instanceof AuthChangedError || (error instanceof ApiError && error.status === 409)) return error.message;
  if (error instanceof ApiError) return `${action}（HTTP ${error.status}）`;
  return `${action}，请稍后重试`;
}

export function createFavoritesStore(deps: FavoritesStoreDeps) {
  const favoritesState = reactive({
    favoriteItems: [] as PerformanceDTO[],
    favoriteTracks: [] as FavoriteTrack[],
    favoritesStatus: { ...PENDING_STATUS },
    localFavoriteCount: 0,
  });
  const { favoriteItems: items, favoriteTracks: tracks, favoritesStatus: status, localFavoriteCount: localCount } =
    toRefs(favoritesState);
  const ids = computed(() => new Set(items.value.map(({ id }) => id)));

  let auth: AuthState = { status: "unknown", user: null, error: null };
  let source: FavoritesSource = "pending";
  let accountId: string | null = null;
  // Invalidate pending work whenever the source or account changes.
  let generation = 0;
  let chain: Promise<void> = Promise.resolve();
  let loadQueued = false;
  let refreshWanted = false;

  let local: PerformanceDTO[] = [];
  let confirmed: FmFavoriteDTO[] = [];
  let pending: Change[] = [];
  let resolved = new Map<string, PerformanceDTO>();
  let removed = new Map<string, PerformanceRemovalDTO>();

  function setError(error: string | null) {
    status.value = { ...status.value, error };
  }

  function enqueue<T>(task: (gen: number) => Promise<T>): Promise<T> {
    const gen = generation;
    const result = chain.then(() => task(gen));
    chain = result.then(() => undefined, () => undefined);
    return result;
  }

  function trackOf(performanceId: string): string {
    const perf = resolved.get(performanceId);
    if (perf) return perf.id;
    const record = removed.get(performanceId);
    return record ? record.id : performanceId;
  }

  function applyChange(entries: FmFavoriteDTO[], change: Change): FmFavoriteDTO[] {
    if (change.op === "add") return applyOps(entries, [change]);
    return entries.filter(({ performanceId }) => trackOf(performanceId) !== change.trackId);
  }

  // Overlay unconfirmed changes on the last server response.
  function displayedEntries(): FmFavoriteDTO[] {
    return pending.reduce(applyChange, confirmed);
  }

  function publish() {
    const nextItems: PerformanceDTO[] = [];
    const nextTracks: FavoriteTrack[] = [];
    if (source === "guest") {
      for (const item of local) {
        nextItems.push(item);
        nextTracks.push(removed.get(item.id) ?? item);
      }
    }
    if (source === "account") {
      const seen = new Set<string>();
      for (const { performanceId } of displayedEntries()) {
        const perf = resolved.get(performanceId);
        const track = perf ?? removed.get(performanceId);
        if (!track || seen.has(track.id)) continue;
        seen.add(track.id);
        nextTracks.push(track);
        if (perf) nextItems.push(perf);
      }
    }
    items.value = nextItems;
    tracks.value = nextTracks;
  }

  function readLocal(): PerformanceDTO[] {
    const fail = (log: string, detail: unknown, message: string) => {
      console.warn(log, detail);
      if (source === "guest") deps.notify(message);
      return [];
    };
    let raw: string | null;
    try {
      raw = deps.storage()?.getItem(FAVORITES_STORAGE_KEY) ?? null;
    } catch (error) {
      return fail("读取本机电台收藏失败", error, "读取本机收藏失败：存储不可用");
    }
    if (raw === null) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return fail("本机电台收藏不是有效的 JSON，已忽略", error, "本机收藏数据损坏，已忽略");
    }
    if (!Array.isArray(parsed)) return fail("本机电台收藏不是数组，已忽略", parsed, "本机收藏数据损坏，已忽略");
    const seen = new Set<string>();
    const valid: PerformanceDTO[] = [];
    for (const entry of parsed) {
      if (!isFavoriteItem(entry) || seen.has(entry.id)) continue;
      seen.add(entry.id);
      valid.push(entry);
    }
    if (valid.length !== parsed.length) console.warn(`本机电台收藏里有 ${parsed.length - valid.length} 条无效或重复，已忽略`);
    return valid;
  }

  function writeLocal(next: readonly PerformanceDTO[]): boolean {
    try {
      const storage = deps.storage();
      if (!storage) return false;
      storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
      return true;
    } catch (error) {
      console.warn("写入本机电台收藏失败", error);
      deps.notify("收藏没有保存：存储不可用或空间已满");
      return false;
    }
  }

  function updateLocal(change: (latest: PerformanceDTO[]) => PerformanceDTO[]): boolean {
    const latest = readLocal();
    const next = change(latest);
    if (next !== latest && !writeLocal(next)) return false;
    local = next;
    publish();
    return true;
  }

  async function lookupAll(performanceIds: readonly string[]): Promise<SongsLookupResponse> {
    const found: SongsLookupResponse = { performances: {}, removed: {} };
    for (let start = 0; start < performanceIds.length; start += LOOKUP_CHUNK) {
      const page = await deps.lookup(performanceIds.slice(start, start + LOOKUP_CHUNK));
      Object.assign(found.performances, page.performances);
      Object.assign(found.removed, page.removed);
    }
    return found;
  }

  function absorb(found: SongsLookupResponse) {
    for (const [requested, perf] of Object.entries(found.performances)) {
      resolved.set(requested, perf);
      resolved.set(perf.id, perf);
    }
    for (const [requested, record] of Object.entries(found.removed)) removed.set(requested, record);
  }

  function nextAddedAt(): number {
    const [newest] = displayedEntries();
    return Math.max(deps.now(), newest ? newest.addedAt + 1 : 0);
  }

  function timed(ops: readonly FmFavoriteOp[]): TimedOp[] {
    let next = nextAddedAt();
    return ops.map((op) => ({ ...op, addedAt: op.op === "add" ? next++ : 0 }));
  }

  function linkedIds(trackId: string): string[] {
    return [...new Set([trackId, ...confirmed.map(({ performanceId }) => performanceId).filter((id) => trackOf(id) === trackId)])];
  }

  function submitChange(change: Change) {
    pending = [...pending, change];
    publish();
    void enqueue(async (gen) => {
      if (gen !== generation) return;
      const ops: TimedOp[] = change.op === "add"
        ? [change]
        : linkedIds(change.trackId).map((performanceId) => ({ op: "remove", performanceId, addedAt: 0 }));
      assert(ops.length <= FM_SYNC_MAX_OPS, "一首收藏关联的编号超过单次提交上限");
      try {
        await deps.syncFavorites(withoutTimes(ops));
        if (gen !== generation) return;
        confirmed = applyOps(confirmed, ops);
      } catch (error) {
        if (gen !== generation) return;
        console.warn("电台收藏同步失败", ops, error);
        if (error instanceof AuthChangedError) loadAccount();
        else deps.notify(failureMessage(error, "收藏保存失败"));
      }
      pending = pending.filter((item) => item !== change);
      publish();
    });
  }

  // Migrate aliases oldest first, skipping removals already queued by the user.
  function migrateRenamed() {
    void enqueue(async (gen) => {
      if (gen !== generation) return;
      const canceled = new Set(pending.flatMap((change) => change.op === "removeTrack" ? [change.trackId] : []));
      const renames = confirmed.flatMap(({ performanceId }) => {
        const perf = resolved.get(performanceId);
        return perf && perf.id !== performanceId && !canceled.has(perf.id) ? [[performanceId, perf.id] as const] : [];
      }).reverse();
      const pairsPerBatch = FM_SYNC_MAX_OPS / 2;
      for (let start = 0; start < renames.length; start += pairsPerBatch) {
        const ops = timed(renames.slice(start, start + pairsPerBatch).flatMap(([from, to]): FmFavoriteOp[] => [
          { op: "remove", performanceId: from },
          { op: "add", performanceId: to },
        ]));
        try {
          await deps.syncFavorites(withoutTimes(ops));
        } catch (error) {
          if (gen !== generation) return;
          console.warn("电台收藏的曲目编号更新失败", ops, error);
          setError(failureMessage(error, "收藏曲目编号更新失败"));
          return;
        }
        if (gen !== generation) return;
        confirmed = applyOps(confirmed, ops);
        publish();
      }
    });
  }

  function loadAccount() {
    if (loadQueued) return;
    loadQueued = true;
    void enqueue(async (gen) => {
      if (gen !== generation) return;
      loadQueued = false;
      try {
        const current = await deps.currentAccount();
        if (gen !== generation) return;
        assert(current === accountId, "登录账号已经变化，收藏来源却没有跟着切换");
        const entries = parseAccountFavorites(await deps.fetchFavorites());
        if (gen !== generation) return;
        const unknown = entries.map(({ performanceId }) => performanceId).filter((id) => !resolved.has(id) && !removed.has(id));
        const found = await lookupAll(unknown);
        if (gen !== generation) return;
        absorb(found);
        confirmed = entries;
        status.value = { source, loaded: true, error: null };
        publish();
        migrateRenamed();
      } catch (error) {
        if (gen !== generation) return;
        console.warn("读取电台账号收藏失败", error);
        setError(failureMessage(error, "收藏读取失败"));
      }
    });
  }

  function refreshGuest() {
    void enqueue(async (gen) => {
      if (gen !== generation) return;
      try {
        const found = await lookupAll(local.map(({ id }) => id));
        if (gen !== generation) return;
        removed = new Map(Object.entries(found.removed));
        if (Object.keys(found.performances).length) updateLocal((latest) => replaceSnapshots(latest, found.performances));
        status.value = { source, loaded: true, error: null };
      } catch (error) {
        if (gen !== generation) return;
        console.warn("查询电台收藏的现行演唱失败", error);
        status.value = { source, loaded: true, error: failureMessage(error, "收藏曲目状态更新失败") };
      }
      publish();
    });
  }

  function reset(next: FavoritesSource) {
    generation += 1;
    chain = Promise.resolve();
    loadQueued = false;
    refreshWanted = false;
    source = next;
    accountId = null;
    local = [];
    confirmed = [];
    pending = [];
    resolved = new Map();
    removed = new Map();
    localCount.value = 0;
    status.value = { source: next, loaded: false, error: null };
  }

  function setAuth(next: AuthState) {
    auth = next;
    if (next.status === "unknown" && source !== "pending") {
      reset("pending");
      publish();
    }
    if (next.status === "authenticated") {
      if (source !== "account" || accountId !== next.user.id) {
        reset("account");
        accountId = next.user.id;
        localCount.value = readLocal().length;
        publish();
        loadAccount();
      } else if (refreshWanted) {
        refreshWanted = false;
        loadAccount();
      }
    }
    if (next.status === "anonymous" && source !== "guest") {
      reset("guest");
      local = readLocal();
      publish();
      refreshGuest();
    }
  }

  function writeBlocker(): string | null {
    const ready = source === "guest"
      ? auth.status === "anonymous"
      : source === "account" && auth.status === "authenticated" && auth.user.id === accountId;
    if (!ready) return auth.status === "unavailable" ? "登录状态读取失败，收藏暂时不能修改" : "正在确认登录状态，请稍后再试";
    if (source === "account" && !status.value.loaded) {
      return status.value.error ? "收藏还没读到，重新读取后再修改" : "正在读取收藏，请稍后再试";
    }
    return null;
  }

  function writable(): boolean {
    const blocker = writeBlocker();
    if (blocker) deps.notify(blocker);
    return !blocker;
  }

  function removeTrack(trackId: string) {
    if (source === "guest") {
      updateLocal((latest) => latest.some(({ id }) => id === trackId) ? latest.filter(({ id }) => id !== trackId) : latest);
      return;
    }
    if (!displayedEntries().some(({ performanceId }) => trackOf(performanceId) === trackId)) return;
    submitChange({ op: "removeTrack", trackId });
  }

  function toggleFavorite(perf: PerformanceDTO): boolean {
    if (!writable()) return false;
    if (ids.value.has(perf.id)) {
      removeTrack(perf.id);
      return false;
    }
    if (source === "guest") return updateLocal((latest) => latest.some(({ id }) => id === perf.id) ? latest : [perf, ...latest]);
    resolved.set(perf.id, perf);
    submitChange({ op: "add", performanceId: perf.id, addedAt: nextAddedAt() });
    return true;
  }

  function removeFavorite(performanceId: string): void {
    if (!writable()) return;
    removeTrack(performanceId);
  }

  function favoriteUndo(performanceId: string) {
    return { label: "撤销", op: "undoFavorite", args: [performanceId, generation] as [string, number] };
  }

  function undoFavorite(performanceId: string, createdIn: number): void {
    if (createdIn !== generation) {
      deps.notify("登录状态已经变化，撤销没有执行");
      return;
    }
    removeFavorite(performanceId);
  }

  function toggleFavoriteWithNotice(perf: PerformanceDTO): void {
    if (toggleFavorite(perf)) deps.notify("已收藏", favoriteUndo(perf.id));
  }

  // Remove each batch from local storage only after the server accepts it.
  function mergeLocalFavorites(): Promise<MergeResult> {
    const blocker = writeBlocker();
    if (blocker) return Promise.reject(new Error(blocker));
    const startedIn = generation;
    const merge = enqueue(async (gen): Promise<MergeResult> => {
      if (gen !== generation) throw new AuthChangedError();
      const snapshot = readLocal();
      let found: SongsLookupResponse;
      try {
        found = await lookupAll(snapshot.map(({ id }) => id));
      } catch (error) {
        if (gen !== generation) throw new AuthChangedError();
        console.warn("合并本机电台收藏时查询曲库失败", error);
        throw new Error(failureMessage(error, "查询曲库失败"));
      }
      if (gen !== generation) throw new AuthChangedError();
      absorb(found);
      const groups = new Map<string, string[]>();
      let skipped = 0;
      for (const item of [...snapshot].reverse()) {
        const perf = found.performances[item.id];
        if (!perf) {
          skipped += 1;
          continue;
        }
        const group = groups.get(perf.id);
        if (group) group.push(item.id);
        else groups.set(perf.id, [item.id]);
      }
      const batches = [...groups];
      let merged = 0;
      for (let start = 0; start < batches.length; start += FM_SYNC_MAX_OPS) {
        const batch = batches.slice(start, start + FM_SYNC_MAX_OPS);
        const ops = timed(batch.map(([performanceId]) => ({ op: "add", performanceId })));
        try {
          await deps.syncFavorites(ops.map(({ op, performanceId }) => ({ op, performanceId })));
        } catch (error) {
          if (gen !== generation) throw new AuthChangedError();
          console.warn("合并本机电台收藏失败", ops, error);
          throw new Error(`合并中断：${failureMessage(error, "收藏保存失败")}。已合并 ${merged} 首。`);
        }
        if (gen !== generation) throw new AuthChangedError();
        confirmed = applyOps(confirmed, ops);
        publish();
        const done = new Set(batch.flatMap(([, localIds]) => localIds));
        const rest = readLocal().filter(({ id }) => !done.has(id));
        if (!writeLocal(rest)) throw new Error(`已合并 ${merged + done.size} 首，但没能从本机删掉这些收藏。`);
        merged += done.size;
        localCount.value = rest.length;
      }
      return { merged, skipped };
    });
    const reload = () => {
      if (startedIn === generation) loadAccount();
    };
    void merge.then(reload, reload);
    return merge;
  }

  function clearLocalFavorites(): boolean {
    if (!writeLocal([])) return false;
    localCount.value = 0;
    return true;
  }

  function reloadLocal() {
    if (source === "guest") {
      local = readLocal();
      publish();
    }
    if (source === "account") localCount.value = readLocal().length;
  }

  function refreshAccount() {
    if (source !== "account") return;
    if (auth.status === "authenticated" && auth.user.id === accountId) loadAccount();
    else refreshWanted = true;
  }

  function retryFavorites() {
    if (source === "guest") refreshGuest();
    if (source === "account") loadAccount();
  }

  async function whenIdle(): Promise<void> {
    let current: Promise<void>;
    do {
      current = chain;
      await current;
    } while (current !== chain);
  }

  return {
    favoritesState,
    favoriteItems: items,
    favoriteTracks: tracks,
    favoriteIds: ids,
    favoritesStatus: status,
    localFavoriteCount: localCount,
    isFavorite: (performanceId: string) => ids.value.has(performanceId),
    toggleFavorite,
    removeFavorite,
    favoriteUndo,
    undoFavorite,
    toggleFavoriteWithNotice,
    mergeLocalFavorites,
    clearLocalFavorites,
    retryFavorites,
    setAuth,
    reloadLocal,
    refreshAccount,
    whenIdle,
  };
}

export const favorites = createFavoritesStore({
  storage: () => typeof window === "undefined" ? null : window.localStorage ?? null,
  currentAccount: currentFmAccount,
  fetchFavorites: fetchAccountFavorites,
  syncFavorites: syncAccountFavorites,
  lookup: (performanceIds) => lookupSongs(performanceIds),
  notify: fmNotify,
  now: Date.now,
});

export const {
  favoritesState, favoriteItems, favoriteTracks, favoriteIds, favoritesStatus, localFavoriteCount,
  isFavorite, toggleFavorite, removeFavorite, favoriteUndo, undoFavorite, toggleFavoriteWithNotice,
  mergeLocalFavorites, clearLocalFavorites, retryFavorites, refreshAccount, reloadLocal,
} = favorites;
