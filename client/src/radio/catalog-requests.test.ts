import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { fetchSessions } from "../fm/api";
import { ApiError } from "../fm/api-core";
import type { LiveSessionSummaryDTO, SessionsListResponse } from "../fm/asfm";
import { deferred } from "../fm/test-helpers";
import { defaultSessionFilters } from "./session-list-state";
import { useRadioData } from "./useRadioData";
import { useSessionList } from "./useSessionList";

vi.mock("../fm/api", () => ({ fetchSessions: vi.fn() }));

const page = (id: string, nextCursor: string | null = null): SessionsListResponse => ({
  items: [{ id } as LiveSessionSummaryDTO], nextCursor, total: 2,
});

let scope: ReturnType<typeof effectScope>;
beforeEach(() => { scope = effectScope(); });
afterEach(() => {
  scope.stop();
  vi.clearAllMocks();
});

it("cancels a pending next page and ignores its response after the filter changes", async () => {
  const old = deferred<SessionsListResponse>();
  vi.mocked(fetchSessions).mockResolvedValueOnce(page("a", "next")).mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(page("new"));
  const list = scope.run(() => useSessionList())!;
  await nextTick();
  const pending = list.loadMore();
  list.filters.value.members.push("嘉然");
  list.filters.value.hasSongs = false;
  await nextTick();
  expect(vi.mocked(fetchSessions).mock.calls[1][1]?.signal?.aborted).toBe(true);
  expect(fetchSessions).toHaveBeenLastCalledWith(expect.objectContaining({
    members: ["嘉然"], hasSongs: false, cursor: null,
  }), expect.anything());
  old.resolve(page("stale"));
  await pending;
  expect(list.page.value).toEqual(page("new"));
  expect(list.loading.value).toBe(false);
});

it("restores a tab without a request and retries a failed page at the same cursor", async () => {
  const saved = { filters: defaultSessionFilters(), page: page("a", "next") };
  const list = scope.run(() => useSessionList(saved))!;
  expect(fetchSessions).not.toHaveBeenCalled();
  vi.mocked(fetchSessions).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(page("b"));
  await list.loadMore();
  expect(list.page.value).toEqual(saved.page);
  expect(list.failed.value).toBe(true);
  await list.loadMore();
  expect(list.failed.value).toBe(false);
  expect(list.page.value?.items.map(item => item.id)).toEqual(["a", "b"]);
  expect(vi.mocked(fetchSessions).mock.calls.map(([query]) => query?.cursor)).toEqual(["next", "next"]);
  await list.loadMore();
  expect(fetchSessions).toHaveBeenCalledTimes(2);
});

it("distinguishes a missing detail and an ordinary failure and cancels a superseded ID", async () => {
  const old = deferred<string>();
  const id = ref("a");
  const load = vi.fn().mockReturnValueOnce(old.promise).mockRejectedValueOnce(new ApiError("missing", 404))
    .mockRejectedValueOnce(new ApiError("failed", 500)).mockResolvedValueOnce("ready");
  const state = scope.run(() => useRadioData<string>(opts => load(id.value, opts.signal)))!;
  expect(state.status.value).toBe("loading");
  id.value = "b";
  await nextTick();
  expect(load.mock.calls[0][1].aborted).toBe(true);
  old.resolve("stale");
  await nextTick();
  expect(state.data.value).toBeUndefined();
  expect(state.status.value).toBe("missing");
  state.retry();
  await nextTick();
  expect(state.status.value).toBe("failed");
  state.retry();
  await nextTick();
  expect(state.data.value).toBe("ready");
  scope.stop();
  expect(load.mock.lastCall?.[1].aborted).toBe(true);
});
