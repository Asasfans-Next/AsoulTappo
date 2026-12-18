<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { fmAccountId } from "../../fm/account";
import { fmCoverUrl } from "../../fm/api";
import type { PlaylistSummary } from "../../fm/library-api";
import { openRadioDetail } from "../../radio/nav";
import { addTracks, libraryRevision, playlistDialog, resolveSongs } from "../../radio/personal";
import { fm } from "../../radio/remote";
import { isLiveTrack } from "../../radio/trackText";
import Icon from "../../ui/Icon.vue";
import CoverCard from "./CoverCard.vue";

const props = defineProps<{ search: string }>();
const lists = shallowRef<PlaylistSummary[]>([]);
const covers = shallowRef(new Map<string, string | null>());
const failed = ref(false);
const visible = computed(() => lists.value.filter(item => item.name.toLowerCase().includes(props.search.trim().toLowerCase())));
watch([fmAccountId, libraryRevision], async ([owner], _, cleanup) => {
  failed.value = false;
  lists.value = [];
  covers.value = new Map();
  if (!owner) return;
  const c = new AbortController();
  cleanup(() => c.abort());
  try {
    const { items } = await fm("listPersonal", owner);
    if (c.signal.aborted) return;
    lists.value = items;
    const ids = [...new Set(items.flatMap(i => i.firstId ? [i.firstId] : []))];
    const rows = await resolveSongs(ids, c.signal);
    if (!c.signal.aborted) covers.value = new Map(rows.filter(isLiveTrack).map(t => [t.id, fmCoverUrl(t)]));
  } catch { if (!c.signal.aborted) failed.value = true; }
}, { immediate: true });
</script>

<template>
  <section>
    <header>
      <h3 class="ui-label">我的歌单</h3>
      <button class="ui-btn small ghost" @click="playlistDialog = 'link'"><Icon name="copy" :size="15" />粘贴链接</button>
      <button class="ui-btn small" @click="addTracks([])"><Icon name="plus" :size="16" />新建歌单</button>
    </header>
    <div v-if="visible.length" class="shelf">
      <button v-for="list in visible" :key="list.id" @click="openRadioDetail('personal', list.id)">
        <CoverCard :url="covers.get(list.firstId ?? '')" :seed="list.id" :ratio="1" size="sm" />
        <span><b>{{ list.name }}</b><small>{{ list.count }} 首 · {{ list.shared ? '已分享' : '私有' }}</small></span>
      </button>
    </div>
    <button v-if="failed" class="ui-btn small ghost" @click="libraryRevision++">重新加载我的歌单</button>
  </section>
</template>

<style scoped>
header, .shelf button { display: flex; align-items: center; gap: 10px; }
h3 { margin: 0 auto 0 0; }
.shelf { display: grid; grid-template-columns: repeat(auto-fill, minmax(195px, 1fr)); gap: 14px; padding: 12px 4px 0; }
.shelf button { min-width: 0; background: none; text-align: left; cursor: pointer; border: 0; padding: 0; font: inherit; color: var(--ink); }
.shelf .cover-card { width: 60px; flex: none; }
.shelf span { flex: 1; min-width: 0; }
b, small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
b { font-size: var(--fs-strong); }
small { margin-top: 4px; color: var(--ink-3); font-size: var(--fs-body); }
</style>
