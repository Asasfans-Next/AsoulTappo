import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from "vue";
import { fetchSongFacets, fetchSongs } from "../fm/api";
import type { SongsFacetsResponse, SongsQueryParams, SongsSearchResponse } from "../fm/asfm";
import { groupByDay, groupBySession, sessionHeadMembers } from "../fm/catalog-groups";
import { parseSessionTitle } from "../fm/session-title";
import { songsFacetsKey, toSongsFacetsQueryParams, toSongsQueryParams, type SongsFilterState, type SongsSort } from "../fm/songs-state";
import { VERSION_TYPE_LABELS } from "./trackText";
import { catalogDayLabel } from "./track-days";

export function appendPage(first: SongsSearchResponse, next: SongsSearchResponse): SongsSearchResponse {
  const ids = new Set(first.items.map(({ id }) => id));
  return {
    ...next,
    items: [...first.items, ...next.items.filter(({ id }) => !ids.has(id))],
    sessions: { ...first.sessions, ...next.sessions },
  };
}

export function catalogSessions(page: SongsSearchResponse) {
  return groupBySession(page.items, new Map(Object.entries(page.sessions))).map((group) => {
    const { key, items } = group;
    if (group.kind === "loose") {
      const title = [...new Set(items.map(({ versionType }) => VERSION_TYPE_LABELS[versionType]))].join("、");
      return { key, items, title, session: null, count: `${items.length} 首` };
    }
    const { session } = group;
    const { name, tags, hour } = parseSessionTitle(session.title);
    const when = hour === null ? session.date : `${session.date} ${String(hour).padStart(2, "0")}:00`;
    const members = sessionHeadMembers(items, session.members).join("、");
    const count = items.length === session.songCount ? `${items.length} 首` : `${items.length} / ${session.songCount} 首`;
    return { key, items, title: name, session, tags, when, members, count };
  });
}

export function catalogDays(page: SongsSearchResponse, sort: SongsSort, currentYear: number) {
  if (sort === "hot" || sort === "duration") return [{ key: "all", label: null, items: page.items }];
  // Newest follows the session date even for performances after midnight.
  return groupByDay(page.items, (item) => sort === "newest" && item.sessionId ? page.sessions[item.sessionId].date : item.date)
    .map(({ key, day, items }) => ({ key, label: catalogDayLabel(day, currentYear), items }));
}

/** The songs `params` finds, read a page at a time and from the start when it changes. */
export function useSongPages(params: () => SongsQueryParams) {
  const page = shallowRef<SongsSearchResponse>();
  const phase = ref<"loading" | "failed" | "ready" | "more" | "moreFailed">("loading");
  let request: AbortController | undefined;
  onScopeDispose(() => request?.abort());

  async function load(previous?: SongsSearchResponse) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    phase.value = previous ? "more" : "loading";
    if (!previous) page.value = undefined;
    try {
      const result = await fetchSongs({ ...params(), cursor: previous?.nextCursor }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      page.value = previous ? appendPage(previous, result) : result;
      phase.value = "ready";
    } catch {
      if (!controller.signal.aborted) phase.value = previous ? "moreFailed" : "failed";
    }
  }

  const reload = () => load();
  function loadMore() {
    if (!page.value?.nextCursor || phase.value === "more") return;
    return load(page.value);
  }
  watch(() => JSON.stringify(params()), reload, { immediate: true });

  return { page, phase, reload, loadMore };
}

export function useCatalog(filters: Ref<SongsFilterState>) {
  const pages = useSongPages(() => toSongsQueryParams(filters.value));

  // Counts do not depend on the sort or cursor. Missing counts leave every filter selectable.
  const stored = shallowRef<{ key: string; facets: SongsFacetsResponse }>();
  const key = computed(() => songsFacetsKey(filters.value));
  const facets = computed(() => stored.value?.key === key.value ? stored.value.facets : undefined);
  watch(key, async (current, _, cleanup) => {
    if (stored.value?.key === current) return;
    const controller = new AbortController();
    cleanup(() => controller.abort());
    try {
      const counts = await fetchSongFacets(toSongsFacetsQueryParams(filters.value), { signal: controller.signal });
      if (!controller.signal.aborted) stored.value = { key: current, facets: counts };
    } catch {
      // The catalog works without facet counts.
    }
  }, { immediate: true });

  return { ...pages, facets };
}
