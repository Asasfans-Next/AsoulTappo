// data, status and accountEpoch are refs into recentState.
import { reactive, toRefs } from "vue";
import { assert } from "./api-core";
import { AuthChangedError, currentFmAccount, getAuthState, type AuthState } from "./account";
import {
  clearRecentPlays, deleteRecentPlay, fetchRecentPlays, FM_RECENT_MAX, recordRecentPlay,
  saveFmPreferences, type FmRecentDTO,
} from "./library-api";

export interface RecentData {
  items: readonly FmRecentDTO[];
  historyEnabled: boolean;
}

export type RecentStatus = "idle" | "loading" | "ready" | "error";

export interface RecentStoreDeps {
  auth: () => AuthState;
  confirmAccount: () => Promise<string | null>;
}

export function createRecentStore(deps: RecentStoreDeps) {
  const recentState = reactive({
    data: null as RecentData | null,
    status: "idle" as RecentStatus,
    accountEpoch: 0,
  });
  const { data, status, accountEpoch: epoch } = toRefs(recentState);
  let owner: string | null = null;
  let loading: Promise<void> | null = null;
  let lastReadOk = false;
  let queue: Promise<void> = Promise.resolve();

  function syncAccount(): void {
    const state = deps.auth();
    if (state.status === "checking" || state.status === "unavailable") return;
    const id = state.status === "authenticated" ? state.user.id : null;
    if (id === owner) return;
    owner = id;
    loading = null;
    lastReadOk = false;
    queue = Promise.resolve();
    epoch.value++;
    data.value = null;
    status.value = "idle";
  }

  function requireOwner(action: string): number {
    syncAccount();
    assert(owner !== null, `没有登录账号时${action}了最近播放`);
    return epoch.value;
  }

  function current(started: number): boolean {
    syncAccount();
    return started === epoch.value;
  }

  // Serialize reads and writes so a late record cannot undo a clear.
  function enqueue<T>(run: () => Promise<T>): Promise<T> {
    const task = queue.then(run);
    queue = task.then(() => undefined, () => undefined);
    return task;
  }

  function request<T>(started: number, send: () => Promise<T>, apply: (result: T) => void): Promise<boolean> {
    return enqueue(async () => {
      if (!current(started)) return false;
      const expected = owner;
      const confirmed = await deps.confirmAccount();
      if (!current(started) || confirmed !== expected) return false;
      const result = await send();
      if (current(started)) apply(result);
      return true;
    });
  }

  async function change<T>(started: number, send: () => Promise<T>, apply: (result: T) => void): Promise<void> {
    if (!(await request(started, send, apply))) throw new AuthChangedError();
  }

  function update(change: (current: RecentData) => RecentData): void {
    const current = data.value;
    assert(current, "最近播放还没读取");
    data.value = change(current);
  }

  function load(): Promise<void> {
    const started = requireOwner("读取");
    if (loading) return loading;
    status.value = "loading";
    const task = request(started, fetchRecentPlays, ({ items, historyEnabled }) => {
      lastReadOk = true;
      data.value = { items, historyEnabled };
      status.value = "ready";
    }).then(() => undefined, (error: unknown) => {
      if (!current(started)) return;
      console.warn("读取最近播放失败", error);
      lastReadOk = false;
      status.value = "error";
    }).finally(() => {
      if (loading === task) loading = null;
    });
    loading = task;
    return task;
  }

  function ensureLoaded(): void {
    requireOwner("读取");
    if (status.value === "idle") void load();
  }

  async function record(performanceId: string): Promise<void> {
    syncAccount();
    if (owner === null) return;
    // Check the last completed read when this write reaches the front of the queue.
    const enabled = () => lastReadOk && data.value?.historyEnabled === true;
    if (status.value !== "loading" && !enabled()) void load();
    const send = async () => enabled() ? recordRecentPlay(performanceId) : null;
    await request(epoch.value, send, (result) => {
      if (!result) return;
      const { recorded } = result;
      update((current) => recorded
        ? {
            ...current,
            items: [
              { performanceId, playedAt: Date.now() },
              ...current.items.filter((item) => item.performanceId !== performanceId),
            ].slice(0, FM_RECENT_MAX),
          }
        : { ...current, historyEnabled: false });
    });
  }

  function remove(performanceIds: readonly string[]): Promise<void> {
    const removed = new Set(performanceIds);
    return change(requireOwner("删除"), () => Promise.all(performanceIds.map(deleteRecentPlay)), () => {
      update((current) => ({ ...current, items: current.items.filter((item) => !removed.has(item.performanceId)) }));
    });
  }

  function clear(account: number): Promise<void> {
    if (requireOwner("清空") !== account) return Promise.reject(new AuthChangedError());
    return change(account, clearRecentPlays, () => update((current) => ({ ...current, items: [] })));
  }

  function setHistoryEnabled(enabled: boolean): Promise<void> {
    return change(requireOwner("设置"), () => saveFmPreferences({ historyEnabled: enabled }), (saved) => {
      update((current) => ({ ...current, historyEnabled: saved.historyEnabled }));
    });
  }

  return { recentState, data, status, accountEpoch: epoch, syncAccount, load, ensureLoaded, record, remove, clear, setHistoryEnabled };
}

export type RecentStore = ReturnType<typeof createRecentStore>;

export const recentPlays = createRecentStore({
  auth: getAuthState,
  confirmAccount: currentFmAccount,
});

export const { recentState, syncAccount, load: loadRecent, ensureLoaded: ensureRecentLoaded,
  record: recordRecent, remove: removeRecent, clear: clearRecent, setHistoryEnabled } = recentPlays;
