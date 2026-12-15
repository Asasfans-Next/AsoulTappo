<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { fetchWorkDetail, fmCoverUrl } from "../../fm/api";
import type { SongSort, VersionType } from "../../fm/asfm";
import { copyRadioLink } from "../../radio/detail-actions";
import { openRadioTab } from "../../radio/nav";
import { fmWorkPath } from "../../radio/trackText";
import { useRadioData } from "../../radio/useRadioData";
import { VERSION_SORT_OPTIONS, versionTypes, workFacts, workVersions } from "../../radio/works-state";
import FilterChips from "../../ui/FilterChips.vue";
import Icon from "../../ui/Icon.vue";
import SegTabs from "../../ui/SegTabs.vue";
import DetailActions from "./DetailActions.vue";
import DetailHeader from "./DetailHeader.vue";
import DetailMembers from "./DetailMembers.vue";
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
const all = computed(() => workVersions(work.value?.performances ?? []));
const types = computed(() => versionTypes(all.value));
const versions = computed(() => workVersions(all.value, type.value, sort.value));
const sortMenu = computed(() => [
  { label: "最热在前", icon: sort.value === "hot" ? "check" : undefined, run: () => { sort.value = "hot"; } },
  { label: "最长在前", icon: sort.value === "duration" ? "check" : undefined, run: () => { sort.value = "duration"; } },
]);
</script>

<template>
  <template v-if="work">
    <DetailHeader kind="作品" :title="work.canonicalTitle" :cover="cover" :facts="workFacts(work)">
      <template #below><DetailMembers v-if="work.members.length" :members="work.members" /></template>
      <DetailActions v-slot="{ close }" :items="all" menu-label="作品操作" :menu-items="sortMenu">
        <button type="button" role="menuitem" class="copy" @click="close(); copyRadioLink(fmWorkPath(work.id))">
          <Icon name="copy" :size="16" />复制作品链接
        </button>
        <span class="sort-label">版本排序</span>
      </DetailActions>
    </DetailHeader>
    <template v-if="all.length">
      <div class="filters">
        <SegTabs v-model="type" :tabs="types" label="按版本类型筛选" />
        <FilterChips v-model="sort" :options="VERSION_SORT_OPTIONS" label="版本排序" />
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
.filters { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.filters .seg { min-width: 0; flex: 0 1 auto; }
.copy {
  display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 10px; border: 0; border-radius: var(--radius-s);
  background: transparent; font: inherit; font-size: var(--fs-body); color: var(--ink); cursor: pointer;
}
.copy:hover, .copy:focus-visible { background: var(--c-50); --paper: 1; }
.sort-label { margin: 4px 10px; font-size: var(--fs-label); font-weight: 700; color: var(--ink-3); }
</style>
