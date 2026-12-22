<script lang="ts">
// The playlist browser keeps favourites and a grid of square covers below the category keys.
let saved: { items: PlaylistSummaryDTO[]; search: string; category: string } | undefined;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { fetchPlaylists, fmCoverUrl } from "../../fm/api";
import type { PlaylistSummaryDTO } from "../../fm/asfm";
import { favoriteItems, favoritesStatus, favoriteTracks } from "../../fm/favorites-store";
import { openRadioDetail, openRadioMine, radioNav } from "../../radio/nav";
import { groupPlaylists, searchPlaylists } from "../../radio/playlist-groups";
import { useRadioData } from "../../radio/useRadioData";
import Icon from "../../ui/Icon.vue";
import SegTabs from "../../ui/SegTabs.vue";
import BrowseHeader from "./BrowseHeader.vue";
import BrowsePicker from "./BrowsePicker.vue";
import CoverCard from "./CoverCard.vue";
import PersonalShelf from "./PersonalShelf.vue";
import LoadState from "../../ui/LoadState.vue";

const { data: items, status, retry } = useRadioData(fetchPlaylists, saved?.items);
const search = ref(saved?.search ?? "");
const category = ref(saved?.category ?? "");
saved = undefined;
onBeforeUnmount(() => {
  if (radioNav.stack.length && items.value) saved = { items: items.value, search: search.value, category: category.value };
});

const results = computed(() => searchPlaylists(items.value ?? [], search.value));
const groups = computed(() => groupPlaylists(results.value));
const tabs = computed(() => [{ id: "", label: "全部" }, ...groups.value.map(({ category }) => ({ id: category, label: category }))]);
// Eight categories fit across the page. Keep the current choice on the strip when more are available.
const strip = computed(() => {
  if (tabs.value.length <= 8) return tabs.value;
  const first = tabs.value.slice(0, 6);
  const rest = tabs.value.slice(6);
  return [...first, rest.find(tab => tab.id === category.value) ?? rest[0]!];
});
const overflow = computed(() => tabs.value.filter(tab => !strip.value.includes(tab)).map(tab => ({ value: tab.id })));
watch(groups, list => {
  if (!list.some(group => group.category === category.value)) category.value = "";
});
const visible = computed(() => category.value ? groups.value.filter(group => group.category === category.value) : groups.value);
const favoriteCover = computed(() => favoriteItems.value[0] && fmCoverUrl(favoriteItems.value[0]));
const favoriteCount = computed(() => favoritesStatus.value.loaded
  ? `${favoriteTracks.value.length.toLocaleString("zh-CN")} 首`
  : favoritesStatus.value.error ? "读取失败" : "正在读取");
</script>

<template>
  <div class="playlists">
    <BrowseHeader v-model="search" title="歌单" :count="items && results.length" unit="张歌单" placeholder="搜索歌单" />
      <button type="button" class="card favorites" @click="openRadioMine('favorites')">
        <CoverCard v-if="favoriteCover" :url="favoriteCover" seed="favorites" :ratio="1" size="sm" />
        <span v-else class="heart"><Icon name="heart" :size="26" /></span>
        <span><b>我的收藏</b><small>{{ favoriteCount }}</small></span>
        <Icon name="forward" :size="16" />
      </button>
    <PersonalShelf :search="search" />
    <div v-if="status === 'loading'" class="grid" role="status" aria-label="正在加载歌单">
      <div v-for="n in 10" :key="n" class="placeholder" aria-hidden="true"></div>
    </div>
    <LoadState v-else-if="!items" text="歌单加载失败" error action="重试" @action="retry" />
    <template v-else>
      <div v-if="groups.length" class="categories">
        <SegTabs :key="strip.map(t => t.id).join(',')" v-model="category" :tabs="strip" label="歌单类别" />
        <BrowsePicker v-if="overflow.length" label="更多" :options="overflow" :active="false" @pick="category = $event" />
      </div>
      <LoadState v-if="!visible.length" text="没有找到歌单" hint="试试其他歌单名称。" />
      <section v-for="group in visible" :key="group.category" :aria-label="group.category">
        <h3 class="ui-label">{{ group.category }}</h3>
        <div class="grid">
          <button
            v-for="item in group.items" :key="item.id" type="button" class="card"
            @click="openRadioDetail('playlist', item.id)"
          >
            <CoverCard :url="item.coverUrl" :seed="item.id" :ratio="1" />
            <b>{{ item.title }}</b>
            <small>{{ item.songCount }} 首</small>
          </button>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.playlists { display: flex; flex-direction: column; gap: 20px; }
.categories { display: flex; align-items: center; gap: 10px; }
.categories :deep(.seg) { flex: 1; min-width: 0; overflow: hidden; }
.categories :deep(.seg button) { flex: 1 1 0; min-width: 0; padding: 0 6px; }
.categories :deep(.seg button span) { overflow: hidden; text-overflow: ellipsis; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 20px 16px; padding: 4px; }
.card {
  display: flex; flex-direction: column; min-width: 0; gap: 4px; padding: 0; border: 0; text-align: left;
  background: none; color: var(--ink); cursor: pointer; font: inherit;
}
.card b { display: block; font-size: var(--fs-strong); line-height: 1.4; overflow-wrap: anywhere; }
.card small {
  display: block; color: var(--ink-3); font: 800 var(--fs-body)/1.2 var(--font-latin); font-variant-numeric: tabular-nums;
}
.grid .cover-card, .placeholder::before { width: 100%; margin-bottom: 6px; }
.favorites { flex-direction: row; align-items: center; align-self: flex-start; gap: 12px; padding-left: 4px; }
.favorites small { margin-top: 4px; }
.favorites .cover-card, .heart { width: 56px; height: 56px; }
.heart {
  display: grid; place-items: center; border-radius: var(--radius-m);
  background: var(--c-100); --paper: 1; color: var(--coral-ink);
}
.placeholder::before, .placeholder::after { content: ""; display: block; background: var(--c-100); --paper: 1; }
.placeholder::before { aspect-ratio: 1; border-radius: var(--radius-m); }
.placeholder::after { width: 68%; height: 12px; margin-top: 10px; border-radius: var(--radius-s); }
</style>
