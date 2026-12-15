<script setup lang="ts">
import { computed } from "vue";
import { openLiveLink } from "../../composables/tauri";
import { fetchSessionDetail, sessionCoverUrl } from "../../fm/api";
import { copyRadioLink } from "../../radio/detail-actions";
import { openRadioTab } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { sessionInfo, sessionReplayUrl } from "../../radio/session-list-state";
import { REPLAY } from "../../radio/session-playback";
import { fmSessionPath } from "../../radio/trackText";
import { useRadioData } from "../../radio/useRadioData";
import DetailActions from "./DetailActions.vue";
import DetailHeader from "./DetailHeader.vue";
import DetailMembers from "./DetailMembers.vue";
import type { RadioMenuItem } from "./RadioMenu.vue";
import RadioState from "./RadioState.vue";
import TrackList from "./TrackList.vue";

const props = defineProps<{ id: string }>();
const { data: session, status, retry } = useRadioData(opts => fetchSessionDetail(props.id, opts));
const info = computed(() => session.value && sessionInfo(session.value));

const menu = computed<RadioMenuItem[]>(() => {
  const item = session.value;
  if (!item) return [];
  const url = sessionReplayUrl(item);
  const actions: RadioMenuItem[] = [];
  if (url) actions.push({
    label: "去 B 站看录播", icon: "external",
    run() {
      void fm("pause");
      void openLiveLink(url);
    },
  });
  actions.push({ label: "复制链接", icon: "copy", run: () => copyRadioLink(fmSessionPath(item.id)) });
  return actions;
});
</script>

<template>
  <template v-if="session && info">
    <DetailHeader
      kind="场次" wide :title="info.name" :cover="sessionCoverUrl(session)"
      :facts="[info.when, info.duration && `录播 ${info.duration}`, `${session.songCount} 首`].filter(Boolean)"
    >
      <template #below>
        <div v-if="session.members.length || info.tags.length" class="meta">
          <DetailMembers v-if="session.members.length" :members="session.members" />
          <span v-for="tag in info.tags" :key="tag" class="ui-tag">{{ tag }}</span>
        </div>
      </template>
      <DetailActions :items="session.performances" replay menu-label="场次操作" :menu-items="menu" />
    </DetailHeader>
    <section v-if="session.performances.length" class="tracks">
      <div class="columns" aria-hidden="true">
        <span>#</span><span>曲目</span><span>录播时间</span><span>时长</span>
      </div>
      <TrackList
        :items="session.performances" :queue-items="session.performances" :play-options="REPLAY" label="本场曲目"
        lead="index" replay-start hide-session-link :show-date="false"
      />
    </section>
    <RadioState v-else text="本场还没有收录曲目" />
  </template>
  <RadioState
    v-else-if="status === 'missing'" text="没有找到这一场" hint="可以在场次列表里按日期或标题查找"
    action="返回场次列表" @action="openRadioTab('sessions')"
  />
  <RadioState v-else-if="status === 'failed'" text="场次加载失败" error action="重试" @action="retry" />
  <RadioState v-else text="正在加载场次" />
</template>

<style scoped>
.meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.meta .ui-tag { max-width: 100%; box-sizing: border-box; white-space: normal; overflow-wrap: anywhere; }
.columns {
  display: grid; grid-template-columns: 28px 1fr 56px 40px; gap: 12px; padding: 6px 78px 6px 8px;
  font-size: var(--fs-label); color: var(--ink-3); text-align: right;
}
.columns span:first-child { text-align: center; }
.columns span:nth-child(2) { text-align: left; }
.tracks :deep(.start) { min-width: 56px; text-align: right; }
</style>
