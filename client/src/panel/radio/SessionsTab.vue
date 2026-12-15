<script lang="ts">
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
import FilterChips from "../../ui/FilterChips.vue";
import Icon from "../../ui/Icon.vue";
import BrowseHeader from "./BrowseHeader.vue";
import Cover from "./Cover.vue";
import RadioMenu, { type RadioMenuItem } from "./RadioMenu.vue";
import RadioState from "./RadioState.vue";
import SessionPlayKey from "./SessionPlayKey.vue";

const { filters, page, loading, failed, load, loadMore } = useSessionList(saved);
saved = undefined;
const { active, pending, play, cancel } = useSessionPlayback("list");
const currentYear = Number(new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Asia/Shanghai" }).format());
const years = listSessionYears(currentYear);
const search = ref(filters.value.q);
const menu = ref<{ key: "年份" | "范围"; anchor: HTMLElement }>();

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

function toggleMenu(key: "年份" | "范围", event: MouseEvent) {
  menu.value = menu.value?.key === key ? undefined : { key, anchor: event.currentTarget as HTMLElement };
}
const options = computed<RadioMenuItem[]>(() => {
  if (menu.value?.key === "年份") return years.map(({ id, label }) => ({
    label, icon: filters.value.year === id ? "check" : undefined, run: () => { filters.value.year = id; },
  }));
  return [true, false].map(hasSongs => ({
    label: hasSongs ? "有歌的场次" : "所有场次",
    icon: filters.value.hasSongs === hasSongs ? "check" : undefined,
    run: () => { filters.value.hasSongs = hasSongs; },
  }));
});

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

onDeactivated(() => {
  menu.value = undefined;
  cancel();
});
onBeforeUnmount(() => {
  if (radioNav.stack.length && page.value) saved = { filters: filters.value, page: page.value };
});
</script>

<template>
  <div class="sessions">
    <BrowseHeader v-model="search" title="场次" :count="page?.total" unit="场" placeholder="搜索场次" @search="applySearch" />
    <div class="filters">
      <div class="members" role="group" aria-label="成员">
        <button type="button" class="ui-chip" :class="{ on: !filters.members.length }" :aria-pressed="!filters.members.length"
          @click="filters.members = []">全部成员</button>
        <button
          v-for="name in MEMBER_NAMES" :key="name" type="button" class="ui-chip"
          :class="{ on: filters.members.includes(name) }" :aria-pressed="filters.members.includes(name)" @click="toggleMember(name)"
        >{{ name }}</button>
      </div>
      <button
        type="button" class="ui-btn small" aria-haspopup="menu" :aria-expanded="menu?.key === '年份'"
        :aria-label="`年份 ${filters.year || '全部年份'}`" @click="toggleMenu('年份', $event)"
      >{{ filters.year ? `${filters.year} 年` : "全部年份" }}<Icon name="down" :size="14" /></button>
      <button type="button" class="ui-btn small" aria-haspopup="menu" :aria-expanded="menu?.key === '范围'"
        @click="toggleMenu('范围', $event)">{{ filters.hasSongs ? "有歌的场次" : "所有场次" }}<Icon name="down" :size="14" /></button>
      <FilterChips v-model="filters.sort" :options="SESSION_SORT_OPTIONS" label="排序" />
      <RadioMenu :open="!!menu" :anchor="menu?.anchor" :items="options" :label="menu?.key ?? '筛选'" @close="menu = undefined" />
    </div>

    <RadioState v-if="!page && failed" text="场次加载失败" error action="重试" @action="load()" />
    <RadioState v-else-if="!page" text="正在加载场次" />
    <RadioState v-else-if="!page.items.length" text="没有找到场次" hint="试试换个关键词或调整筛选" action="重置筛选" @action="reset" />
    <template v-else>
      <section v-for="group in groups" :key="group.month" :aria-label="group.label || '场次'">
        <h3 v-if="group.label" class="ui-label">{{ group.label }}</h3>
        <article v-for="{ session, name, when, duration, preview, tags } in group.cards" :key="session.id" class="session">
          <button type="button" class="card" @click="openRadioDetail('session', session.id)">
            <Cover :url="sessionCoverUrl(session)" size="sm" />
            <span class="body">
              <b :class="{ active: session.id === active }">{{ name }}</b>
              <span class="meta">
                <span v-if="session.members.length">{{ session.members.join("、") }}</span>
                <time :datetime="session.date">{{ when }}</time>
                <span v-if="duration" class="duration"><Icon name="clock" :size="13" />{{ duration }}</span>
                <strong>{{ session.songCount }} 首</strong>
                <span v-for="tag in tags" :key="tag" class="ui-tag">{{ tag }}</span>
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
      <RadioState v-if="failed" text="场次加载失败" error action="重试" @action="loadMore" />
      <button v-else-if="page.nextCursor" ref="more" type="button" class="ui-btn more" :disabled="loading" @click="loadMore">
        {{ loading ? "正在加载场次" : "加载更多场次" }}
      </button>
    </template>
  </div>
</template>

<style scoped>
.sessions { display: flex; flex-direction: column; gap: 18px; }
.filters, .members { display: flex; align-items: center; gap: 6px; }
.filters { flex-wrap: wrap; gap: 10px; }
.members { margin-right: auto; padding-bottom: 2px; }
.members .ui-chip, .filters .ui-btn { padding: 0 9px; }
.session { display: flex; align-items: center; gap: 12px; padding: 7px 4px; }
.card {
  min-width: 0; flex: 1; display: flex; gap: 14px; align-items: center; padding: 0; border: 0;
  color: var(--ink); background: transparent; font: inherit; text-align: left; cursor: pointer;
  transition: transform var(--dur-fast);
}
.card:hover { transform: translateY(-1px); }
.card:hover .radio-cover { filter: brightness(1.04); }
.radio-cover { width: 144px; height: 81px; border-radius: var(--radius-m); }
.body { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.body b, .preview { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.body b { font-size: var(--fs-strong); font-weight: 800; }
.active, .meta strong { color: var(--coral-ink); }
.meta, .duration { display: flex; align-items: center; gap: 4px; }
.meta { flex-wrap: wrap; gap: 4px 12px; font-size: var(--fs-label); color: var(--ink-2); }
.meta .ui-tag { max-width: 100%; box-sizing: border-box; overflow: hidden; text-overflow: ellipsis; }
.preview { color: var(--ink-3); font-size: var(--fs-label); }
.more { align-self: center; }
</style>
