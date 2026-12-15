<script setup lang="ts">
// A work's cover and performers, with version selection and ordering in one row above its recordings.
import { computed, ref, watch } from "vue";
import { fetchWorkDetail, fmCoverUrl } from "../../fm/api";
import type { SongSort, VersionType } from "../../fm/asfm";
import { copyRadioLink } from "../../radio/detail-actions";
import { openRadioTab } from "../../radio/nav";
import { fmWorkPath } from "../../radio/trackText";
import { useRadioData } from "../../radio/useRadioData";
import { VERSION_SORT_OPTIONS, versionTypes, workFacts, workVersions } from "../../radio/works-state";
import Icon from "../../ui/Icon.vue";
import SegTabs from "../../ui/SegTabs.vue";
import DetailActions from "./DetailActions.vue";
import DetailHeader from "./DetailHeader.vue";
import DetailMembers from "./DetailMembers.vue";
import RadioPicker from "./RadioPicker.vue";
import RadioState from "./RadioState.vue";
import TrackList from "./TrackList.vue";

const props = defineProps<{ id: string }>();
const { data: work, status, retry } = useRadioData(opts => fetchWorkDetail(props.id, opts));
const type = ref<VersionType | "">("");
const sort = ref<SongSort>("newest");
watch(() => props.id, () => {
  type.value = "";
  sort.value = "newest";
});
const cover = computed(() => {
  const item = work.value;
  return item && (fmCoverUrl(item) ?? (item.performances[0] && fmCoverUrl(item.performances[0])));
});
const facts = computed(() => {
  const item = work.value;
  if (!item) return [];
  const artist = `原唱 ${item.originalArtist}`;
  return workFacts(item).map(fact => fact === `${artist}（待确认）` ? artist : fact);
});
const all = computed(() => workVersions(work.value?.performances ?? []));
const types = computed(() => versionTypes(all.value));
const sortOptions = VERSION_SORT_OPTIONS.map(({ id, label }) => ({ value: id, label }));
const versions = computed(() => workVersions(all.value, type.value, sort.value));
const sortMenu = computed(() => [
  { label: "最热在前", icon: sort.value === "hot" ? "check" : undefined, run: () => { sort.value = "hot"; } },
  { label: "最长在前", icon: sort.value === "duration" ? "check" : undefined, run: () => { sort.value = "duration"; } },
]);
</script>

<template>
  <template v-if="work">
    <DetailHeader kind="作品" :seed="work.id" :title="work.canonicalTitle" :cover="cover" :facts="facts">
      <template #below><DetailMembers v-if="work.members.length" :members="work.members" /></template>
      <DetailActions v-slot="{ close }" :items="all" menu-label="作品操作" :menu-items="sortMenu">
        <button type="button" role="menuitem" class="ui-btn ghost copy" @click="close(); copyRadioLink(fmWorkPath(work.id))">
          <Icon name="copy" :size="16" />复制作品链接
        </button>
        <span class="sort-label">版本排序</span>
      </DetailActions>
    </DetailHeader>
    <template v-if="all.length">
      <div class="filters">
        <SegTabs v-model="type" :tabs="types" label="按版本类型筛选" />
        <RadioPicker label="版本排序" :options="sortOptions" :value="sort" @pick="sort = $event" />
      </div>
      <TrackList
        :items="versions" :queue-items="versions" :label="`${work.canonicalTitle}的演唱版本`"
        primary="members" hide-work-link
      />
    </template>
    <RadioState v-else text="还没有收录演唱版本" />
  </template>
  <RadioState v-else-if="status === 'missing'" text="没有找到这首作品" hint="可在曲库搜索歌名或原唱。" action="去曲库"
    @action="openRadioTab('songs')" />
  <RadioState v-else-if="status === 'failed'" text="作品详情加载失败" error action="重试" @action="retry" />
  <RadioState v-else text="正在加载作品" />
</template>

<style scoped>
.filters { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.copy { justify-content: flex-start; padding: 0 10px; }
.sort-label { margin: 4px 10px; font-size: var(--fs-label); font-weight: 700; color: var(--ink-3); }
</style>
