<script setup lang="ts">
// A member portrait and popular tracks followed by expandable shelves of sessions, works and collaborators.
import { computed, onDeactivated, ref, watch } from "vue";
import { fetchMemberDetail, fmCoverUrl, lookupSongs, sessionCoverUrl } from "../../fm/api";
import { parseSessionTitle } from "../../fm/session-title";
import { memberTopTrackIds, memberTopTracks } from "../../radio/member-tracks";
import { openRadioDetail, openRadioTab } from "../../radio/nav";
import { useSessionPlayback } from "../../radio/session-playback";
import { useMemberAvatars, useRadioData } from "../../radio/useRadioData";
import Icon from "../../ui/Icon.vue";
import SegTabs from "../../ui/SegTabs.vue";
import Cover from "./Cover.vue";
import CoverCard from "./CoverCard.vue";
import DetailActions from "./DetailActions.vue";
import DetailHeader from "./DetailHeader.vue";
import DetailShelf from "./DetailShelf.vue";
import LoadState from "../../ui/LoadState.vue";
import MemberSongs from "./MemberSongs.vue";
import SessionPlayKey from "./SessionPlayKey.vue";
import TrackList from "./TrackList.vue";

const props = defineProps<{ id: string }>();
const { data: member, status, retry } = useRadioData(opts => fetchMemberDetail(props.id, opts));
const { data: tracks, status: tracksStatus, retry: reloadTracks } = useRadioData(async opts => {
  const ids = memberTopTrackIds(member.value?.topWorks ?? []);
  if (!ids.length) return [];
  const result = await lookupSongs(ids, opts);
  return memberTopTracks(ids, result.performances);
});
const avatars = useMemberAvatars();
const { active, pending, play, cancel } = useSessionPlayback("shelf");
const expanded = ref(false);
const views: { id: "top" | "all"; label: string }[] = [{ id: "top", label: "唱得最多" }, { id: "all", label: "全部演唱" }];
const view = ref<"top" | "all">("top");
onDeactivated(cancel);
watch(() => props.id, () => {
  expanded.value = false;
  view.value = "top";
  cancel();
});

const facts = computed(() => {
  const item = member.value;
  if (!item) return [];
  return [
    item.firstDate && item.lastDate ? `${item.firstDate} 至 ${item.lastDate}` : "",
    `${item.sessionCount.toLocaleString("zh-CN")} 场直播`,
    `唱过 ${item.workCount.toLocaleString("zh-CN")} 首歌`,
  ].filter(Boolean);
});
const sessions = computed(() => member.value?.recentSessions.map(session => ({
  session, name: parseSessionTitle(session.title).name,
  canPlay: session.previewSongs.some(song => song.hasAudio) || session.replayBvid,
})));
</script>

<template>
  <template v-if="member">
    <DetailHeader kind="成员" round :title="member.name" :cover="member.avatarUrl" :facts="facts">
      <DetailActions :items="tracks ?? []" play-text="播放热门曲目" @play="cancel" />
    </DetailHeader>
    <section class="top">
      <SegTabs v-model="view" label="成员曲目" :tabs="views" />
      <MemberSongs v-if="view === 'all'" :name="member.name" />
      <template v-else-if="tracks?.length">
        <TrackList
          id="member-top-tracks" :items="expanded ? tracks : tracks.slice(0, 10)" :queue-items="tracks"
          :label="`${member.name}唱得最多的曲目`" @play="cancel"
        />
        <button
          v-if="tracks.length > 10" type="button" class="ui-btn ghost small expand numbers" aria-controls="member-top-tracks"
          :aria-expanded="expanded" @click="expanded = !expanded"
        >{{ expanded ? "收起曲目" : `展开 ${tracks.length} 首` }}<Icon name="down" :size="14" /></button>
      </template>
      <LoadState v-else-if="tracksStatus === 'loading'" text="正在加载热门曲目" />
      <LoadState v-else-if="!tracks" text="热门曲目加载失败" error action="重试" @action="reloadTracks" />
      <LoadState v-else text="暂无热门曲目" />
    </section>
    <template v-if="view === 'top'">
      <DetailShelf v-if="sessions?.length" v-slot="{ items }" title="最近的场次" :items="sessions" :min-width="172">
        <article v-for="{ session, name, canPlay } in items" :key="session.id" class="session">
          <button type="button" class="card" :class="{ playable: canPlay }" @click="openRadioDetail('session', session.id)">
            <CoverCard :url="sessionCoverUrl(session)" :seed="session.id" />
            <b>{{ name }}</b>
            <small>{{ session.members.join("、") || session.hostMember }}</small>
            <small class="numbers">{{ session.date }} · {{ session.songCount }} 首</small>
          </button>
          <SessionPlayKey
            v-if="canPlay" small :name="name" :active="active === session.id" :busy="pending === session.id"
            @click="play(session.id, name)"
          />
        </article>
      </DetailShelf>
      <DetailShelf v-if="member.originalWorks.length" v-slot="{ items }" title="原唱作品" :items="member.originalWorks" :min-width="136">
        <button
          v-for="work in items" :key="work.id" type="button" class="card"
          @click="openRadioDetail('work', work.id)"
        >
          <CoverCard :url="fmCoverUrl(work)" :seed="work.id" />
          <b>{{ work.canonicalTitle }}</b>
          <small v-if="work.originalArtist">{{ work.originalArtist }}</small>
        </button>
      </DetailShelf>
      <DetailShelf v-if="member.collaborations.length" v-slot="{ items }" title="合唱搭档" :items="member.collaborations" :min-width="106">
        <button
          v-for="partner in items" :key="partner.name" type="button" class="card partner"
          @click="openRadioDetail('member', partner.name)"
        >
          <Cover :url="avatars.get(partner.name)" />
          <b>{{ partner.name }}</b>
          <small class="numbers">{{ partner.count.toLocaleString("zh-CN") }} 次合唱</small>
        </button>
      </DetailShelf>
    </template>
  </template>
  <LoadState v-else-if="status === 'missing'" text="没有找到这位成员" hint="返回电台首页查看成员。" action="返回电台首页"
    @action="openRadioTab('home')" />
  <LoadState v-else-if="status === 'failed'" text="成员加载失败" error action="重试" @action="retry" />
  <LoadState v-else text="正在加载成员" />
</template>

<style scoped>
/* The tabs share their row with the search of all songs. Everything after takes a row of its own. */
.top { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px 16px; }
.top > :deep(*) { flex: 0 0 100%; min-width: 0; }
.top > :first-child { flex: none; margin-right: auto; }
.top > :deep(.browse-head) { flex: 1; }
.top > .expand { flex: none; }
.expand[aria-expanded="true"] :deep(svg) { transform: rotate(180deg); }
.numbers { font-family: var(--font-latin); font-variant-numeric: tabular-nums; }
.session { position: relative; min-width: 0; }
.card {
  width: 100%; min-width: 0; display: flex; flex-direction: column; gap: 3px; padding: 0; border: 0;
  background: none; color: var(--ink); text-align: left; cursor: pointer; font: inherit;
}
.cover-card { margin-bottom: 6px; }
.playable small { margin-right: 36px; }
.session .play { position: absolute; bottom: 4px; right: 0; }
.card b, .card small { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card b { font-size: var(--fs-strong); }
.card small { font-size: var(--fs-label); color: var(--ink-2); }
.partner { align-items: center; }
.partner .radio-cover { width: 76px; height: 76px; border-radius: 50%; margin-bottom: 5px; }
@media (prefers-reduced-motion: no-preference) {
  .partner .radio-cover { transition: translate var(--dur-fast) var(--ease-out); }
  .partner:hover .radio-cover { translate: 0 -2px; }
}
</style>
