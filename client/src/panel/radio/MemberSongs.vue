<script setup lang="ts">
// Everything a member sang, searched by title and read on as the end comes into view.
import { computed, ref, watch } from "vue";
import { isPerformanceAudioPlayable, SONG_QUERY_MAX_LENGTH, type MemberName, type SongsQueryParams } from "../../fm/asfm";
import { DEFAULT_PAGE_LIMIT, limitSongQuery } from "../../fm/songs-state";
import { useSongPages } from "../../radio/catalog-page";
import { fm } from "../../radio/remote";
import Icon from "../../ui/Icon.vue";
import LoadState from "../../ui/LoadState.vue";
import BrowseHeader from "./BrowseHeader.vue";
import TrackList from "./TrackList.vue";
import TrackSkeleton from "./TrackSkeleton.vue";

const props = defineProps<{ name: MemberName }>();
const draft = ref("");
const q = ref("");
function search() {
  q.value = limitSongQuery(draft.value);
}
watch(draft, (text, _, cleanup) => {
  if (!text.trim()) return search();
  const timer = setTimeout(search, 250);
  cleanup(() => clearTimeout(timer));
});

const params = computed<SongsQueryParams>(() => ({
  members: [props.name], performancesOnly: true, scope: "title", q: q.value, sort: "newest", limit: DEFAULT_PAGE_LIMIT,
}));
const { page, phase, reload, loadMore } = useSongPages(() => params.value);
const canPlay = computed(() => page.value && (page.value.nextCursor || page.value.items.some(isPerformanceAudioPlayable)));

// A failed page waits for the button.
const more = ref<HTMLButtonElement>();
watch([more, phase], ([el, state], _, cleanup) => {
  if (!el || state !== "ready") return;
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) void loadMore();
  });
  observer.observe(el);
  cleanup(() => observer.disconnect());
}, { flush: "post" });
</script>

<template>
  <BrowseHeader
    v-model="draft" :title="`${name}的演唱`" unit="次" :placeholder="`搜索${name}唱过的歌`"
    :maxlength="SONG_QUERY_MAX_LENGTH" @search="search"
  >
    <template #title><small class="num">{{ page ? `${page.total.toLocaleString("zh-CN")} 次` : "" }}</small></template>
    <template #action>
      <button type="button" class="ui-btn primary small" :disabled="!canPlay" @click="fm('playCatalog', params, 'list')">
        <Icon name="play" :size="14" />播放全部
      </button>
      <button
        type="button" class="ui-btn ghost small" title="随机播放" aria-label="随机播放" :disabled="!canPlay"
        @click="fm('playCatalog', params, 'shuffle')"
      ><Icon name="shuffle" :size="16" /></button>
    </template>
  </BrowseHeader>
  <TrackSkeleton v-if="phase === 'loading'" />
  <LoadState v-else-if="phase === 'failed'" text="演唱加载失败" error action="重试" @action="reload" />
  <LoadState v-else-if="!page?.items.length" text="没有找到匹配的演唱" action="清除搜索" @action="draft = ''" />
  <template v-else>
    <TrackList :items="page.items" :label="`${name}的全部演唱`" :catalog="params" />
    <footer v-if="page.nextCursor">
      <div v-if="phase === 'moreFailed'" class="ui-error" role="alert">演唱加载失败</div>
      <button ref="more" type="button" class="ui-btn small" :disabled="phase === 'more'" @click="loadMore">
        {{ phase === "moreFailed" ? "重试" : "加载更多演唱" }}
      </button>
    </footer>
  </template>
</template>

<style scoped>
.num { color: var(--ink-2); white-space: nowrap; font-family: var(--font-latin); font-variant-numeric: tabular-nums; }
footer { display: flex; flex-direction: column; align-items: center; }
</style>
