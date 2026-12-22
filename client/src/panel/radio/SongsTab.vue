<script setup lang="ts">
// The song catalog with a single row of filters, a sheet of extra choices and two ways to group the tracks.
import { computed, onActivated, onDeactivated, ref, watch } from "vue";
import { openLiveLink } from "../../composables/tauri";
import { sessionCoverUrl } from "../../fm/api";
import { isPerformanceAudioPlayable, SONG_QUERY_MAX_LENGTH } from "../../fm/asfm";
import { canGroupBySession } from "../../fm/catalog-groups";
import { countActiveFilters, formatNumber, toSongsQueryParams, ORDERED_MEMBERS, SEARCH_SCOPE_OPTIONS, SONG_SORT_OPTIONS } from "../../fm/songs-state";
import {
  countPanelFilters, genreOptions, moodOptions, PANEL_FILTER_DEFAULTS, panelChoices, presetFilters, toggleMember,
} from "../../radio/catalog-filters";
import { catalogDays, catalogSessions, useCatalog } from "../../radio/catalog-page";
import { openFeedback } from "../../radio/feedback";
import { openRadioDetail, radioNav, type SongsPreset } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { beijingYear } from "../../radio/track-days";
import Icon from "../../ui/Icon.vue";
import Modal from "../../ui/Modal.vue";
import SegTabs from "../../ui/SegTabs.vue";
import BrowseHeader from "./BrowseHeader.vue";
import BrowsePicker from "./BrowsePicker.vue";
import CoverCard from "./CoverCard.vue";
import LoadState from "../../ui/LoadState.vue";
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
const panelCount = computed(() => countPanelFilters(filters.value) + Number(!!filters.value.mood) + Number(filters.value.playableOnly));
const panel = computed(() => panelChoices(filters.value, facets.value, currentYear));

type View = "session" | "song";
const view = ref<View>("session");
const groupable = computed(() => canGroupBySession(filters.value));
const shownView = computed(() => groupable.value ? view.value : "song");
const views = computed(() => [
  { id: "session" as const, label: "按场次", disabled: !groupable.value },
  { id: "song" as const, label: "按歌曲" },
]);
const sessions = computed(() => page.value ? catalogSessions(page.value) : []);
const days = computed(() => page.value ? catalogDays(page.value, filters.value.sort, currentYear) : []);
const params = computed(() => toSongsQueryParams(filters.value));
const canPlay = computed(() => page.value && (page.value.nextCursor || page.value.items.some(isPerformanceAudioPlayable)));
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
  <section class="catalog">
    <BrowseHeader
      v-model="draft" title="曲库" :count="page && formatNumber(page.total)" unit="首" placeholder="搜索歌名、原唱或场次"
      :maxlength="SONG_QUERY_MAX_LENGTH" @search="search"
    >
      <template #action>
        <button type="button" class="ui-btn primary" :disabled="!canPlay" @click="fm('playCatalog', params, 'list')">
          <Icon name="play" :size="16" />播放全部
        </button>
        <button type="button" class="ui-btn ghost" title="随机播放" aria-label="随机播放" :disabled="!canPlay"
          @click="fm('playCatalog', params, 'shuffle')">
          <Icon name="shuffle" :size="16" />
        </button>
      </template>
      <BrowsePicker
        label="搜索范围" :options="SEARCH_SCOPE_OPTIONS" :value="filters.scope" :active="filters.scope !== 'all'"
        @pick="filters.scope = $event"
      />
    </BrowseHeader>

    <div class="controls">
      <div class="filters" role="group" aria-label="筛选">
        <BrowsePicker
          label="成员" :options="members" :multiple="filters.members" :active="!!filters.members.length"
          @pick="filters.members = toggleMember(filters.members, $event)" @clear="filters.members = []; filters.memberMode = 'any'"
        />
        <BrowsePicker
          label="曲风" clearable grid :options="genres" :value="filters.genre" :active="!!filters.genre"
          @pick="filters.genre = $event" @clear="filters.genre = null"
        />
        <BrowsePicker
          label="排序" :options="SONG_SORT_OPTIONS" :value="filters.sort" :active="filters.sort !== 'newest'"
          @pick="filters.sort = $event"
        />
        <button
          type="button" class="ui-btn small" :class="{ on: panelCount > 0 }" :aria-pressed="panelCount > 0"
          aria-haspopup="dialog" :aria-expanded="expanded" @click="expanded = true"
        >更多筛选<span v-if="panelCount" class="num">{{ panelCount }}</span><Icon name="down" :size="14" /></button>
      </div>
      <SegTabs label="列表视图" :tabs="views" :model-value="shownView" @update:model-value="view = $event" />
    </div>
    <Modal v-if="expanded" title="更多筛选" heading wide still @close="expanded = false">
      <div class="panel">
        <div class="facet" role="group" aria-label="情绪">
          <b>情绪</b>
          <div class="choices moods">
            <button
              v-for="mood in moods" :key="mood.value" type="button" class="ui-btn small"
              :class="{ on: filters.mood === mood.value }" :aria-pressed="filters.mood === mood.value"
              :disabled="mood.count === 0 && filters.mood !== mood.value"
              @click="filters.mood = filters.mood === mood.value ? null : mood.value"
            >{{ mood.value }}<span v-if="mood.count !== undefined" class="num">{{ mood.count.toLocaleString("zh-CN") }}</span></button>
          </div>
        </div>
        <template v-for="row in panel" :key="row.label">
          <div v-if="row.options.length" class="facet" role="group" :aria-label="row.label">
            <b>{{ row.label }}</b>
            <div class="choices">
              <button
                v-for="option in row.options" :key="option.label" type="button" class="ui-btn small"
                :class="{ on: option.selected, num: row.label === '年份' }" :aria-pressed="option.selected"
                @click="Object.assign(filters, option.patch)"
              >{{ option.label }}</button>
            </div>
          </div>
        </template>
        <div class="panel-actions">
          <label>能播放<input v-model="filters.playableOnly" type="checkbox" class="ui-switch" /></label>
          <button
            type="button" class="ui-btn ghost small" :disabled="!panelCount"
            @click="Object.assign(filters, PANEL_FILTER_DEFAULTS, { mood: null, playableOnly: false })"
          >清除这些条件</button>
        </div>
      </div>
    </Modal>

    <TrackSkeleton v-if="phase === 'loading'" />
    <LoadState v-else-if="phase === 'failed'" error text="曲库加载失败" action="重新加载" @action="reload" />
    <LoadState
      v-else-if="!page?.items.length" text="没有找到符合条件的演唱" hint="换个关键词，或减少筛选条件。"
      :action="hasFilters ? '清除全部' : undefined" @action="reset(null)"
    >
      <button type="button" class="ui-btn small" @click="openFeedback({ topic: 'missing', detail: filters.q })">补充缺少的版本</button>
    </LoadState>
    <template v-else>
      <template v-if="shownView === 'session'">
        <article v-for="group in sessions" :key="group.key" class="group">
          <header v-if="group.session" class="session">
            <button type="button" class="detail" @click="openRadioDetail('session', group.session.id)">
              <CoverCard class="frame" :url="sessionCoverUrl(group.session)" :seed="group.session.id" size="sm" />
              <span class="summary">
                <b>{{ group.title }}</b>
                <span class="facts">
                  <span v-if="group.tags[0]" class="kind">{{ group.tags[0] }}</span>
                  <span v-if="group.members">{{ group.members }}</span>
                  <time class="num" :datetime="group.session.date">{{ group.when }}</time>
                  <strong class="num">{{ group.count }}</strong>
                </span>
              </span>
            </button>
            <button
              v-if="group.session.replayUrl" type="button" class="ui-btn small ghost" @click="watchReplay(group.session.replayUrl)"
            >看录播<Icon name="external" :size="14" /></button>
          </header>
          <h3 v-else class="ui-label">{{ group.title }}<small>{{ group.count }}</small></h3>
          <TrackList :items="group.items" :label="group.title" :catalog="params" :show-date="!group.session" />
        </article>
      </template>
      <template v-else>
        <section v-for="day in days" :key="day.key" class="group">
          <h3 v-if="day.label" class="ui-label num">{{ day.label }}</h3>
          <TrackList :items="day.items" :label="day.label ?? '曲库结果'" :catalog="params" :show-date="day.label === null" />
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
.catalog { display: flex; flex-direction: column; gap: 18px; }
.controls, .filters, .choices, .panel-actions, .panel-actions label, .session, .detail, .facts {
  display: flex; align-items: center; gap: 10px;
}
.controls, .panel-actions { justify-content: space-between; }
.filters { min-width: 0; }
.filters > :first-child { max-width: 158px; }
.panel { display: flex; flex-direction: column; gap: 16px; padding-top: 6px; }
.facet { display: grid; grid-template-columns: 44px 1fr; gap: 10px; }
.facet b, .panel-actions label { color: var(--ink-2); font: 700 var(--fs-body)/28px var(--font); }
.choices { flex-wrap: wrap; gap: 10px 8px; }
.moods { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.moods .num { color: var(--key-detail, var(--ink-3)); }
.panel-actions { padding-top: 4px; }
.panel-actions label { cursor: pointer; }
.group .ui-label { margin: 4px 0 6px; font-size: var(--fs-strong); }
.session { margin-bottom: 8px; padding: 4px; }
.detail {
  flex: 1; min-width: 0; gap: 14px; border: 0; padding: 0; background: none; color: var(--ink);
  text-align: left; font: 700 var(--fs-strong) var(--font); cursor: pointer;
}
.frame { flex: 0 0 96px; }
.summary { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.summary b, .kind { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.summary b { font-size: var(--fs-number); }
.facts { white-space: nowrap; font: 500 var(--fs-label) var(--font); color: var(--ink-2); }
.facts strong { color: var(--coral-ink); }
.num, .ui-label small { font-family: var(--font-latin); font-variant-numeric: tabular-nums; }
.facts .num { font-size: var(--fs-strong); font-weight: 800; }
.kind { color: var(--coral-ink); font-weight: 800; font-size: var(--fs-caption); }
footer { display: flex; flex-direction: column; align-items: center; padding: 4px; }
@media (prefers-reduced-motion: reduce) {
  .ui-btn, .ui-switch::after { transition: none; }
}
</style>
