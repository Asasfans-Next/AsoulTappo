<script setup lang="ts">
// A session cover, credits and replay keys above the numbered tracks in recording order.
import { computed } from "vue";
import { openLiveLink } from "../../composables/tauri";
import { fetchSessionDetail, sessionCoverUrl } from "../../fm/api";
import { copyRadioLink } from "../../radio/detail-actions";
import { openFeedback } from "../../radio/feedback";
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
import LoadState from "../../ui/LoadState.vue";
import TrackList from "./TrackList.vue";

const props = defineProps<{ id: string }>();
const { data: session, status, retry } = useRadioData(opts => fetchSessionDetail(props.id, opts));
const info = computed(() => session.value && sessionInfo(session.value));

const sessionActions = computed<RadioMenuItem[]>(() => {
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
      kind="场次" :seed="session.id" :title="info.name" :cover="sessionCoverUrl(session)"
      :facts="[info.when, info.duration && `录播 ${info.duration}`, `${session.songCount} 首`].filter(Boolean)"
    >
      <template #tags><span v-if="info.tags.length" class="tags">{{ info.tags.join(" · ") }}</span></template>
      <template #below><DetailMembers v-if="session.members.length" :members="session.members" /></template>
      <DetailActions allow-add :items="session.performances" replay :actions="sessionActions" />
    </DetailHeader>
    <TrackList
      v-if="session.performances.length" :items="session.performances" :queue-items="session.performances"
      :play-options="REPLAY" label="本场曲目" lead="index" replay-start hide-session-link :show-date="false"
    />
    <LoadState v-else text="本场还没有收录曲目" />
    <button
      type="button" class="ui-btn small supplement"
      @click="openFeedback({ topic: 'missing', from: { sessionId: session.id, date: session.date } })"
    >补充缺少的版本</button>
  </template>
  <LoadState
    v-else-if="status === 'missing'" text="没有找到这一场" hint="可以在场次列表里按日期或标题查找"
    action="返回场次列表" @action="openRadioTab('sessions')"
  />
  <LoadState v-else-if="status === 'failed'" text="场次加载失败" error action="重试" @action="retry" />
  <LoadState v-else text="正在加载场次" />
</template>

<style scoped>
.supplement { align-self: center; }
.tags { color: var(--coral-ink); font-size: var(--fs-caption); font-weight: 800; }
</style>
