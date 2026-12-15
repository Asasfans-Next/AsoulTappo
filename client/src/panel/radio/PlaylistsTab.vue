<script lang="ts">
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
import Cover from "./Cover.vue";
import RadioState from "./RadioState.vue";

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
    <div v-if="status === 'loading'" class="grid" role="status" aria-label="正在加载歌单">
      <div v-for="n in 10" :key="n" class="placeholder" aria-hidden="true"></div>
    </div>
    <RadioState v-else-if="!items" text="歌单加载失败" error action="重试" @action="retry" />
    <template v-else>
      <SegTabs v-if="groups.length" :key="tabs.map(t => t.id).join(',')" v-model="category" :tabs="tabs" label="歌单类别" />
      <button type="button" class="card favorites" @click="openRadioMine('favorites')">
        <Cover v-if="favoriteCover" :url="favoriteCover" />
        <span v-else class="heart"><Icon name="heart" :size="26" /></span>
        <span><b>我的收藏</b><small>{{ favoriteCount }}</small></span>
        <Icon name="forward" :size="16" />
      </button>
      <RadioState v-if="!visible.length" text="没有找到歌单" hint="试试其他歌单名称。" />
      <section v-for="group in visible" :key="group.category" :aria-label="group.category">
        <h3 class="ui-label">{{ group.category }}</h3>
        <div class="grid">
          <button
            v-for="item in group.items" :key="item.id" type="button" class="card"
            @click="openRadioDetail('playlist', item.id)"
          >
            <Cover :url="item.coverUrl" size="md" />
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
.grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 18px 14px; }
.card {
  display: flex; flex-direction: column; gap: 4px; padding: 0; border: 0; text-align: left;
  background: transparent; color: var(--ink); cursor: pointer; font: inherit; transition: transform var(--dur-fast);
}
.card:hover { transform: translateY(-2px); }
.card:hover .radio-cover { filter: brightness(1.04); }
.card b { display: block; font-size: var(--fs-strong); line-height: 1.4; overflow-wrap: anywhere; }
.card small { display: block; color: var(--ink-3); font-size: var(--fs-label); }
.radio-cover, .placeholder::before { width: 100%; aspect-ratio: 1; margin-bottom: 4px; border-radius: var(--radius-m); }
.favorites { flex-direction: row; align-items: center; align-self: flex-start; gap: 12px; }
.favorites small { margin-top: 4px; }
.favorites .radio-cover, .heart { width: 56px; height: 56px; margin: 0; }
.heart {
  display: grid; place-items: center; border-radius: var(--radius-m);
  background: var(--c-100); --paper: 1; color: var(--coral-ink);
}
.placeholder::before, .placeholder::after {
  content: ""; display: block; background: color-mix(in srgb, var(--ink-3) 16%, transparent); --paper: 1;
}
.placeholder::after { width: 68%; height: 12px; margin-top: 10px; border-radius: var(--radius-s); }
</style>
