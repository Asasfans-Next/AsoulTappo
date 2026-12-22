<script lang="ts">
// The session browser groups cover cards by month and keeps four filter menus above the list.
// The shell removes the tab cache while a detail is open. Keep the loaded pages for the return trip.
let saved: SessionPage | undefined;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from "vue";
import { sessionCoverUrl } from "../../fm/api";
import { MEMBER_NAMES, type MemberName } from "../../fm/asfm";
import { openRadioDetail, radioNav } from "../../radio/nav";
import {
  defaultSessionFilters, groupSessionsByMonth, listSessionYears, SESSION_SORT_OPTIONS, sessionInfo, sessionMonthLabel,
} from "../../radio/session-list-state";
import { useSessionPlayback } from "../../radio/session-playback";
import { useSessionList, type SessionPage } from "../../radio/useSessionList";
import Icon from "../../ui/Icon.vue";
import BrowseHeader from "./BrowseHeader.vue";
import BrowsePicker from "./BrowsePicker.vue";
import CoverCard from "./CoverCard.vue";
import LoadState from "../../ui/LoadState.vue";
import SessionPlayKey from "./SessionPlayKey.vue";

const { filters, page, loading, failed, load, loadMore } = useSessionList(saved);
saved = undefined;
const { active, pending, play, cancel } = useSessionPlayback("list");
const currentYear = Number(new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Asia/Shanghai" }).format());
const members = MEMBER_NAMES.map(value => ({ value }));
const years = listSessionYears(currentYear).map(({ id, label }) => ({ value: id, label }));
const types = [{ value: true, label: "有歌的场次" }, { value: false, label: "所有场次" }];
const sorts = SESSION_SORT_OPTIONS.map(({ id, label }) => ({ value: id, label }));
const search = ref(filters.value.q);

function applySearch() {
  filters.value.q = search.value.trim();
}
watch(search, (value, _, cleanup) => {
  if (!value.trim()) return applySearch();
  const timer = setTimeout(applySearch, 250);
  cleanup(() => clearTimeout(timer));
});

function reset() {
  search.value = "";
  filters.value = defaultSessionFilters();
}

function toggleMember(name: MemberName) {
  const { members } = filters.value;
  filters.value.members = members.includes(name) ? members.filter(member => member !== name) : [...members, name];
}

const groups = computed(() => {
  const items = page.value?.items ?? [];
  const months = filters.value.sort === "songs" ? new Map([["", items]]) : groupSessionsByMonth(items);
  return Array.from(months, ([month, sessions]) => ({
    month, label: month && sessionMonthLabel(month, currentYear),
    cards: sessions.map(session => ({ session, ...sessionInfo(session) })),
  }));
});

const more = ref<HTMLButtonElement>();
watch(more, (el, _, cleanup) => {
  if (!el) return;
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting) && !failed.value) void loadMore();
  }, { root: el.closest(".ui-scroll") });
  observer.observe(el);
  cleanup(() => observer.disconnect());
});

onDeactivated(cancel);
onBeforeUnmount(() => {
  if (radioNav.stack.length && page.value) saved = { filters: filters.value, page: page.value };
});
</script>

<template>
  <div class="sessions">
    <BrowseHeader v-model="search" title="场次" :count="page?.total" unit="场" placeholder="搜索场次" @search="applySearch" />
    <div class="filters" role="group" aria-label="场次筛选">
      <BrowsePicker
        label="成员" :options="members" :multiple="filters.members" :active="!!filters.members.length"
        @pick="toggleMember" @clear="filters.members = []"
      />
      <BrowsePicker label="年份" numeric :options="years" :value="filters.year" :active="!!filters.year" @pick="filters.year = $event" />
      <BrowsePicker label="类型" :options="types" :value="filters.hasSongs" :active="!filters.hasSongs" @pick="filters.hasSongs = $event" />
      <BrowsePicker
        label="排序" :options="sorts" :value="filters.sort" :active="filters.sort !== 'newest'" @pick="filters.sort = $event"
      />
    </div>

    <LoadState v-if="!page && failed" text="场次加载失败" error action="重试" @action="load()" />
    <LoadState v-else-if="!page" text="正在加载场次" />
    <LoadState v-else-if="!page.items.length" text="没有找到场次" hint="试试换个关键词或调整筛选" action="重置筛选" @action="reset" />
    <template v-else>
      <section v-for="group in groups" :key="group.month" :aria-label="group.label || '场次'">
        <h3 v-if="group.label" class="ui-label num">{{ group.label }}</h3>
        <article v-for="{ session, name, when, duration, preview, tags } in group.cards" :key="session.id" class="session">
          <button type="button" class="card" @click="openRadioDetail('session', session.id)">
            <CoverCard class="frame" :url="sessionCoverUrl(session)" :seed="session.id" size="sm" />
            <span class="body">
              <b :class="{ active: session.id === active }">{{ name }}</b>
              <span class="meta">
                <span v-if="session.members.length">{{ session.members.join("、") }}</span>
                <time class="num" :datetime="session.date">{{ when }}</time>
                <span v-if="duration" class="duration num"><Icon name="clock" :size="13" />{{ duration }}</span>
                <strong class="num">{{ session.songCount }} 首</strong>
                <span v-if="tags[0]" class="kind">{{ tags[0] }}</span>
              </span>
              <span v-if="preview" class="preview">{{ preview }}</span>
            </span>
          </button>
          <SessionPlayKey
            v-if="session.songCount" :name="name" :active="active === session.id" :busy="pending === session.id"
            @click="play(session.id, name)"
          />
        </article>
      </section>
      <LoadState v-if="failed" text="场次加载失败" error action="重试" @action="loadMore" />
      <button v-else-if="page.nextCursor" ref="more" type="button" class="ui-btn more" :disabled="loading" @click="loadMore">
        {{ loading ? "正在加载场次" : "加载更多场次" }}
      </button>
    </template>
  </div>
</template>

<style scoped>
.sessions { display: flex; flex-direction: column; gap: 18px; }
.filters { display: flex; align-items: center; gap: 10px; }
.ui-label { margin-bottom: 4px; font-size: var(--fs-number); }
.session { display: flex; align-items: center; gap: 14px; padding: 10px 4px; }
.card {
  min-width: 0; flex: 1; display: flex; gap: 16px; align-items: center; padding: 0; border: 0;
  color: var(--ink); background: none; font: inherit; text-align: left; cursor: pointer;
}
.frame { flex: 0 0 144px; }
.body { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.body b, .preview, .kind { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.body b { font-size: var(--fs-number); font-weight: 800; }
.active, .meta strong, .kind { color: var(--coral-ink); }
.meta, .duration { display: flex; align-items: center; gap: 4px; }
.meta { white-space: nowrap; gap: 12px; font-size: var(--fs-label); color: var(--ink-2); }
.kind { font-size: var(--fs-caption); font-weight: 800; }
.num { font-family: var(--font-latin); font-variant-numeric: tabular-nums; font-weight: 800; }
.meta .num { font-size: var(--fs-strong); }
.preview { color: var(--ink-3); font-size: var(--fs-label); }
.more { align-self: center; }
@media (prefers-reduced-motion: reduce) {
  .more { transition: none; }
}
</style>
