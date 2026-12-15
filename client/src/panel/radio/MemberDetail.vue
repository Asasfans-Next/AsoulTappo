<script setup lang="ts">
import { computed, onDeactivated, ref, watch } from "vue";
import { fetchMemberDetail, fmCoverUrl, lookupSongs, sessionCoverUrl } from "../../fm/api";
import { parseSessionTitle } from "../../fm/session-title";
import { memberTopTrackIds, memberTopTracks } from "../../radio/member-tracks";
import { openRadioDetail, openRadioTab } from "../../radio/nav";
import { useSessionPlayback } from "../../radio/session-playback";
import { useMemberAvatars, useRadioData } from "../../radio/useRadioData";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";
import DetailActions from "./DetailActions.vue";
import DetailHeader from "./DetailHeader.vue";
import RadioState from "./RadioState.vue";
import SessionPlayKey from "./SessionPlayKey.vue";
import Shelf from "./Shelf.vue";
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
onDeactivated(cancel);
watch(() => props.id, () => {
  expanded.value = false;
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
      <h3 class="ui-label">唱得最多</h3>
      <template v-if="tracks?.length">
        <TrackList
          id="member-top-tracks" :items="expanded ? tracks : tracks.slice(0, 10)" :queue-items="tracks"
          :label="`${member.name}唱得最多的曲目`" @play="cancel"
        />
        <button
          v-if="tracks.length > 10" type="button" class="ui-btn small expand" aria-controls="member-top-tracks"
          :aria-expanded="expanded" @click="expanded = !expanded"
        >{{ expanded ? "收起曲目" : `展开 ${tracks.length} 首` }}<Icon name="down" :size="14" /></button>
      </template>
      <RadioState v-else-if="tracksStatus === 'loading'" text="正在加载热门曲目" />
      <RadioState v-else-if="!tracks" text="热门曲目加载失败" error action="重试" @action="reloadTracks" />
      <RadioState v-else text="暂无热门曲目" />
    </section>
    <Shelf v-if="sessions?.length" title="最近的场次">
      <article v-for="{ session, name, canPlay } in sessions" :key="session.id" class="session">
        <button type="button" class="card" @click="openRadioDetail('session', session.id)">
          <Cover :url="sessionCoverUrl(session)" size="md" />
          <b>{{ name }}</b>
          <small>{{ session.members.join("、") || session.hostMember }}</small>
          <small>{{ session.date }} · {{ session.songCount }} 首</small>
        </button>
        <SessionPlayKey
          v-if="canPlay" small :name="name" :active="active === session.id" :busy="pending === session.id"
          @click="play(session.id, name)"
        />
      </article>
    </Shelf>
    <Shelf v-if="member.originalWorks.length" title="原唱作品">
      <button
        v-for="work in member.originalWorks" :key="work.id" type="button" class="card"
        @click="openRadioDetail('work', work.id)"
      >
        <Cover :url="fmCoverUrl(work)" size="md" />
        <b>{{ work.canonicalTitle }}</b>
        <small v-if="work.originalArtist">{{ work.originalArtist }}</small>
      </button>
    </Shelf>
    <Shelf v-if="member.collaborations.length" title="合唱搭档">
      <button
        v-for="partner in member.collaborations" :key="partner.name" type="button" class="card partner"
        @click="openRadioDetail('member', partner.name)"
      >
        <Cover :url="avatars.get(partner.name)" />
        <b>{{ partner.name }}</b>
        <small>{{ partner.count.toLocaleString("zh-CN") }} 次合唱</small>
      </button>
    </Shelf>
  </template>
  <RadioState v-else-if="status === 'missing'" text="没有找到这位成员" hint="返回电台首页查看成员。" action="返回电台首页"
    @action="openRadioTab('home')" />
  <RadioState v-else-if="status === 'failed'" text="成员加载失败" error action="重试" @action="retry" />
  <RadioState v-else text="正在加载成员" />
</template>

<style scoped>
.top { display: flex; flex-direction: column; }
.expand { align-self: center; margin: 12px 0; }
.expand[aria-expanded="true"] :deep(svg) { transform: rotate(180deg); }
.session { position: relative; }
.card {
  width: 132px; display: flex; flex-direction: column; gap: 4px; padding: 0; border: 0;
  background: transparent; color: var(--ink); text-align: left; cursor: pointer; font: inherit; transition: transform var(--dur-fast);
}
.card:hover { transform: translateY(-1px); }
.card:hover .radio-cover { filter: brightness(1.04); }
.radio-cover { width: 100%; height: 132px; border-radius: var(--radius-m); margin-bottom: 4px; }
.session .card { width: 192px; }
.session .radio-cover { height: 108px; }
.session .play { position: absolute; top: 70px; right: 8px; }
.card b, .card small { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card b { font-size: var(--fs-strong); }
.card small { font-size: var(--fs-label); color: var(--ink-3); }
.partner { width: 112px; align-items: center; }
.partner .radio-cover { width: 84px; height: 84px; border-radius: 50%; }
</style>
