<script setup lang="ts">
// A playlist cover and description with playback and link keys above the track list.
import { computed } from "vue";
import { fetchPlaylistDetail } from "../../fm/api";
import { copyRadioLink } from "../../radio/detail-actions";
import { playlistDuration } from "../../radio/playlist-groups";
import { fmPlaylistPath } from "../../radio/trackText";
import { useRadioData } from "../../radio/useRadioData";
import DetailActions from "./DetailActions.vue";
import DetailHeader from "./DetailHeader.vue";
import LoadState from "../../ui/LoadState.vue";
import TrackList from "./TrackList.vue";

const props = defineProps<{ id: string }>();
const { data: playlist, status, retry } = useRadioData(opts => fetchPlaylistDetail(props.id, opts));
const actions = computed(() => {
  const item = playlist.value;
  return item ? [{ label: "复制歌单链接", icon: "copy", run: () => copyRadioLink(fmPlaylistPath(item.id)) }] : [];
});
</script>

<template>
  <template v-if="playlist">
    <DetailHeader
      kind="歌单" :seed="playlist.id" :title="playlist.title" :cover="playlist.coverUrl"
      :facts="[playlist.category, `${playlist.songCount} 首`, playlistDuration(playlist.totalDurationMs)]"
    >
      <template #below><p v-if="playlist.description" class="description">{{ playlist.description }}</p></template>
      <DetailActions allow-add :items="playlist.items" :actions="actions" />
    </DetailHeader>
    <TrackList v-if="playlist.items.length" :items="playlist.items" :queue-items="playlist.items" label="歌单曲目" />
    <LoadState v-else text="歌单还没有曲目" />
  </template>
  <LoadState v-else-if="status === 'missing'" text="没有找到这张歌单" hint="在歌单栏目里浏览其他歌单。" />
  <LoadState v-else-if="status === 'failed'" text="歌单加载失败" error action="重试" @action="retry" />
  <LoadState v-else text="正在加载歌单" />
</template>

<style scoped>
.description { margin: 0; color: var(--ink-2); font-size: var(--fs-body); white-space: pre-line; overflow-wrap: anywhere; }
</style>
