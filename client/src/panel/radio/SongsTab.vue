<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, watch } from "vue";
import { openLiveLink } from "../../composables/tauri";
import { sessionCoverUrl } from "../../fm/api";
import { isPerformanceAudioPlayable, SONG_QUERY_MAX_LENGTH } from "../../fm/asfm";
import { canGroupBySession } from "../../fm/catalog-groups";
import { countActiveFilters, formatNumber, ORDERED_MEMBERS, SEARCH_SCOPE_OPTIONS, SONG_SORT_OPTIONS } from "../../fm/songs-state";
import {
  countPanelFilters, genreOptions, moodOptions, PANEL_FILTER_DEFAULTS, panelChoices, presetFilters, toggleMember,
} from "../../radio/catalog-filters";
import { catalogDays, catalogSessions, useCatalog } from "../../radio/catalog-page";
import { openRadioDetail, radioNav, type SongsPreset } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { beijingYear } from "../../radio/track-days";
import Icon from "../../ui/Icon.vue";
import SegTabs from "../../ui/SegTabs.vue";
import Cover from "./Cover.vue";
import RadioPicker from "./RadioPicker.vue";
import RadioState from "./RadioState.vue";
import TrackList from "./TrackList.vue";
import TrackSkeleton from "./TrackSkeleton.vue";

const filters = ref(presetFilters(radioNav.songsPreset));
const draft = ref(filters.value.q);
const expanded = ref(false);
const currentYear = beijingYear(Date.now());
function reset(preset: SongsPreset | null) {
  filters.value = presetFilters(preset);
  draft.value = filters.value.q;
  expanded.value = false;
}
watch(() => radioNav.presetId, () => reset(radioNav.songsPreset));

function search() {
  filters.value.q = draft.value.trim();
}
watch(draft, (text, _, cleanup) => {
  if (text.trim() === filters.value.q) return;
  const timer = setTimeout(search, 250);
  cleanup(() => clearTimeout(timer));
});

const { page, phase, facets, reload, loadMore } = useCatalog(filters);
const hasFilters = computed(() => {
  const f = filters.value;
  return !!(f.q || f.scope !== "all" || f.sort !== "newest" || countActiveFilters(f));
});
const members = computed(() => ORDERED_MEMBERS.map((value) => ({
  value, count: facets.value ? facets.value.byMember[value] ?? 0 : undefined,
})));
const genres = computed(() => genreOptions(facets.value));
const moods = computed(() => moodOptions(facets.value));
const panelCount = computed(() => countPanelFilters(filters.value));
const panel = computed(() => panelChoices(filters.value, facets.value, currentYear));

type View = "session" | "song";
const view = ref<View>("session");
const groupable = computed(() => canGroupBySession(filters.value));
const shownView = computed(() => groupable.value ? view.value : "song");
const views = computed(() => [
  { id: "session" as const, label: "按场次", disabled: !groupable.value },
  { id: "song" as const, label: "按歌曲" },
]);
const vSessionHint = (el: HTMLElement) => {
  const button = el.querySelector("button");
  if (button) button.title = button.disabled ? "按最新排序、没有搜索词、没有按情绪曲风等歌曲属性筛选时，才能按场次看" : "";
};
const sessions = computed(() => page.value ? catalogSessions(page.value) : []);
const days = computed(() => page.value ? catalogDays(page.value, filters.value.sort, currentYear) : []);
const canPlay = computed(() => page.value?.items.some(isPerformanceAudioPlayable));
function watchReplay(url: string) {
  void fm("pause");
  void openLiveLink(url);
}

// Reconnect only while a further page is available. A failed page waits for an explicit retry.
const sentinel = ref<HTMLElement>();
const active = ref(true);
onActivated(() => { active.value = true; });
onDeactivated(() => { active.value = false; });
watch([sentinel, active, phase], ([target, visible, state], _, cleanup) => {
  if (!target || !visible || state !== "ready") return;
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && active.value && phase.value === "ready" && sentinel.value === target) void loadMore();
  });
  observer.observe(target);
  cleanup(() => observer.disconnect());
}, { flush: "post" });
</script>

<template>
  <section class="catalog" @keydown.esc="expanded = false">
    <header class="head">
      <h2 class="ui-label">曲库<small v-if="page">{{ formatNumber(page.total) }} 首</small></h2>
      <form role="search" class="search" @submit.prevent="search">
        <Icon name="search" :size="16" />
        <input
          v-model="draft" type="search" class="ui-input" placeholder="搜索歌名、原唱或场次"
          aria-label="搜索曲库" :maxlength="SONG_QUERY_MAX_LENGTH" spellcheck="false"
        />
        <RadioPicker label="搜索范围" :options="SEARCH_SCOPE_OPTIONS" :value="filters.scope" @pick="filters.scope = $event" />
      </form>
    </header>

    <div class="bar" role="group" aria-label="筛选">
      <RadioPicker
        label="成员" :options="members" :multiple="filters.members"
        @pick="filters.members = toggleMember(filters.members, $event)" @clear="filters.members = []; filters.memberMode = 'any'"
      />
      <RadioPicker label="情绪" clearable :options="moods" :value="filters.mood" @pick="filters.mood = $event" @clear="filters.mood = null" />
      <RadioPicker label="曲风" clearable grid :options="genres" :value="filters.genre" @pick="filters.genre = $event" @clear="filters.genre = null" />
      <button
        type="button" class="ui-chip" :class="{ on: filters.playableOnly }"
        :aria-pressed="filters.playableOnly" @click="filters.playableOnly = !filters.playableOnly"
      ><Icon v-if="filters.playableOnly" name="check" :size="14" />能播放</button>
      <RadioPicker label="排序" :options="SONG_SORT_OPTIONS" :value="filters.sort" @pick="filters.sort = $event" />
      <button
        type="button" class="ui-chip more" :class="{ on: expanded || panelCount }" :aria-expanded="expanded" @click="expanded = !expanded"
      >更多筛选<span v-if="panelCount">{{ panelCount }}</span><Icon name="down" :size="14" :class="{ up: expanded }" /></button>
    </div>
    <section v-if="expanded" class="panel" aria-label="更多筛选">
      <template v-for="row in panel" :key="row.label">
        <div v-if="row.options.length" class="facet" role="group" :aria-label="row.label">
          <b>{{ row.label }}</b>
          <div class="bar">
            <button
              v-for="option in row.options" :key="option.label" type="button" class="ui-chip"
              :class="{ on: option.selected }" :aria-pressed="option.selected" @click="Object.assign(filters, option.patch)"
            >{{ option.label }}</button>
          </div>
        </div>
      </template>
      <button
        type="button" class="ui-btn ghost small clear" :disabled="!panelCount" @click="Object.assign(filters, PANEL_FILTER_DEFAULTS)"
      >清除这些条件</button>
    </section>

    <div class="controls">
      <button type="button" class="ui-btn primary" :disabled="!canPlay" @click="page && fm('playQueue', page.items)">
        <Icon name="play" :size="16" />播放全部
      </button>
      <SegTabs v-session-hint label="列表视图" :tabs="views" :model-value="shownView" @update:model-value="view = $event" />
    </div>

    <TrackSkeleton v-if="phase === 'loading'" />
    <RadioState v-else-if="phase === 'failed'" error text="曲库加载失败" action="重新加载" @action="reload" />
    <RadioState
      v-else-if="!page?.items.length" text="没有找到符合条件的演唱" hint="换个关键词，或减少筛选条件。"
      :action="hasFilters ? '清除全部' : undefined" @action="reset(null)"
    />
    <template v-else>
      <template v-if="shownView === 'session'">
        <article v-for="group in sessions" :key="group.key" class="group">
          <header v-if="group.session" class="session">
            <button type="button" class="detail" @click="openRadioDetail('session', group.session.id)">
              <Cover class="frame" :url="sessionCoverUrl(group.session)" />
              <span class="summary">
                <b>{{ group.title }}</b>
                <span class="facts">
                  <span v-for="tag in group.tags" :key="tag" class="ui-tag">{{ tag }}</span>
                  <span v-if="group.members">{{ group.members }}</span>
                  <time>{{ group.when }}</time>
                  <strong>{{ group.count }}</strong>
                </span>
              </span>
            </button>
            <button
              v-if="group.session.replayUrl" type="button" class="ui-btn small ghost" @click="watchReplay(group.session.replayUrl)"
            >看录播<Icon name="external" :size="14" /></button>
          </header>
          <h3 v-else class="ui-label">{{ group.title }}<small>{{ group.count }}</small></h3>
          <TrackList :items="group.items" :label="group.title" :queue-items="page.items" :show-date="!group.session" />
        </article>
      </template>
      <template v-else>
        <section v-for="day in days" :key="day.key" class="group">
          <h3 v-if="day.label" class="ui-label">{{ day.label }}</h3>
          <TrackList :items="day.items" :label="day.label ?? '曲库结果'" :queue-items="page.items" :show-date="day.label === null" />
        </section>
      </template>
      <footer v-if="page.nextCursor">
        <div v-if="phase === 'moreFailed'" class="ui-error" role="alert">曲库加载失败</div>
        <button ref="sentinel" type="button" class="ui-btn small" :disabled="phase === 'more'" @click="loadMore">
          {{ phase === "moreFailed" ? "重新加载" : "加载更多演唱" }}
        </button>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.catalog { display: flex; flex-direction: column; gap: 16px; }
.head, .controls, .bar, .facet, .search, .session, .detail, .facts { display: flex; align-items: center; gap: 10px; }
.head, .controls { justify-content: space-between; }
h2.ui-label { margin: 0; font-size: var(--fs-heading); }
.search { position: relative; color: var(--ink-3); }
.search > svg { position: absolute; left: 12px; pointer-events: none; }
.search .ui-input { width: 284px; padding-left: 36px; background: var(--c-100); --paper: 1; }
.search .ui-input:not(:focus) { box-shadow: none; }
.bar { flex-wrap: wrap; gap: 9px; }
.more { margin-left: auto; }
.up { transform: rotate(180deg); }
.panel { display: flex; flex-direction: column; gap: 12px; }
.facet { align-items: flex-start; }
.facet b { flex: none; width: 44px; color: var(--ink-2); font: 700 var(--fs-body)/28px var(--font); }
.clear { align-self: flex-end; }
.group .ui-label { margin: 4px 0 6px; font-size: var(--fs-strong); }
.session { margin-bottom: 6px; }
.detail {
  flex: 1; min-width: 0; border: 0; padding: 0; background: none; color: var(--ink);
  text-align: left; font: 700 var(--fs-strong) var(--font); cursor: pointer; transition: transform var(--dur-fast);
}
.detail:hover { transform: translateY(-1px); }
.detail:hover .frame { filter: brightness(1.05); }
.frame { width: 96px; height: 54px; }
.summary { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.summary b { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: var(--fs-number); }
.facts { flex-wrap: wrap; gap: 4px 10px; font: 500 var(--fs-label) var(--font); color: var(--ink-2); }
.facts strong { color: var(--coral-ink); }
footer { display: flex; flex-direction: column; align-items: center; padding: 4px; }
</style>
