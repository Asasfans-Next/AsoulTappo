import { onScopeDispose, ref, shallowRef, watch } from "vue";
import { fetchSessions } from "../fm/api";
import type { SessionsListResponse } from "../fm/asfm";
import { defaultSessionFilters, sessionQuery, type SessionFilters } from "./session-list-state";

export interface SessionPage {
  filters: SessionFilters;
  page: SessionsListResponse;
}

export function useSessionList(saved?: SessionPage) {
  const filters = ref(saved?.filters ?? defaultSessionFilters());
  const page = shallowRef(saved?.page);
  const loading = ref(false);
  const failed = ref(false);
  let current: AbortController | undefined;

  async function load(cursor: string | null = null) {
    current?.abort();
    const request = new AbortController();
    current = request;
    loading.value = true;
    failed.value = false;
    if (!cursor) page.value = undefined;
    try {
      const result = await fetchSessions(sessionQuery(filters.value, cursor), { signal: request.signal });
      if (request.signal.aborted) return;
      page.value = page.value ? { ...result, items: [...page.value.items, ...result.items] } : result;
    } catch {
      if (!request.signal.aborted) failed.value = true;
    } finally {
      if (!request.signal.aborted) loading.value = false;
    }
  }

  watch(filters, () => load(), { deep: true, immediate: !saved });
  onScopeDispose(() => current?.abort());

  function loadMore() {
    if (page.value?.nextCursor && !loading.value) return load(page.value.nextCursor);
  }
  return { filters, page, loading, failed, load, loadMore };
}
