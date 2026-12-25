<script setup lang="ts">
// The radio home tab: picks with genre/mood dropdowns and a two-column track well, on-this-day tickets, recent
// sessions with collectible covers, members, and playlists/works shelves. Each shelf fits whole cards without clipping.
import { computed, onBeforeUnmount, onDeactivated, ref, shallowRef } from "vue";
import {
  fetchMembers, fetchOnThisDay, fetchPlaylistDetail, fetchPlaylists, fetchSessionDetail, fetchSessions,
  fetchSongFacets, fetchWorks, sessionCoverUrl,
} from "../../fm/api";
import { isPerformanceAudioPlayable } from "../../fm/asfm";
import { getCurrentTrack, playerState } from "../../fm/player-store";
import { parseSessionTitle } from "../../fm/session-title";
import { formatNumber } from "../../fm/songs-state";
import { genreOptions, moodOptions } from "../../radio/catalog-filters";
import { firstReplayTrackIndex, groupTodayBySession, homeListGroups, OFFICIAL_PLAYLIST_ID } from "../../radio/home-lists";
import { openRadioDetail, openRadioTab } from "../../radio/nav";
import { FEATURED, PICK_LIMIT, pickPreset, pickTitle, usePicks } from "../../radio/picks";
import { fm } from "../../radio/remote";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";
import CoverCard from "./CoverCard.vue";
import HomeChips from "./HomeChips.vue";
import RadioPicker from "./RadioPicker.vue";
import LoadState from "../../ui/LoadState.vue";
import RadioTicket from "./RadioTicket.vue";
import Shelf from "./Shelf.vue";
import TrackList from "./TrackList.vue";
import TrackSkeleton from "./TrackSkeleton.vue";

async function fetchHome(signal: AbortSignal) {
  const opts = { signal };
  const collections = fetchPlaylists(opts).then(async (playlists) => ({
    playlists,
    official: playlists.some(({ id }) => id === OFFICIAL_PLAYLIST_ID) ? await fetchPlaylistDetail(OFFICIAL_PLAYLIST_ID, opts) : null,
  }));
  const [facets, today, sessions, members, works, lists] = await Promise.all([
    fetchSongFacets({}, opts), fetchOnThisDay({ limit: 12 }, opts),
    fetchSessions({ hasSongs: true, sort: "newest", limit: 10 }, opts),
    fetchMembers(opts), fetchWorks({ sort: "count", limit: 12 }, opts), collections,
  ]);
  return {
    facets, members, days: groupTodayBySession(today.items, today.sessionFrames),
    sessions: sessions.items.map((session) => ({ ...session, name: parseSessionTitle(session.title).name })),
    groups: homeListGroups({ ...lists, works: works.items }),
  };
}

const home = shallowRef<Awaited<ReturnType<typeof fetchHome>>>();
const failed = ref(false);
const category = ref("");
const group = computed(() => home.value?.groups.find(({ id }) => id === category.value));
let request: AbortController;
async function loadHome() {
  const controller = new AbortController();
  request = controller;
  failed.value = false;
  try {
    const data = await fetchHome(controller.signal);
    if (controller.signal.aborted) return;
    home.value = data;
    category.value = data.groups[0]?.id ?? "";
  } catch {
    if (controller.signal.aborted) return;
    controller.abort();
    failed.value = true;
  }
}

const { pick, items, status, choose, shuffle, retry } = usePicks();
const title = computed(() => pickTitle(pick.value));
const genres = computed(() => genreOptions(home.value?.facets));
const moods = computed(() => moodOptions(home.value?.facets));
const genre = computed(() => pick.value.kind === "genre" ? pick.value.value : null);
const mood = computed(() => pick.value.kind === "mood" ? pick.value.value : null);
void loadHome();
void choose(FEATURED);

function numParts(text: string) {
  return text.split(/(\d[\d,]*)/).filter(Boolean).map((part) => ({ text: part, num: /^\d/.test(part) }));
}

// A slower session lookup must not replace a queue the user picked afterwards.
const replayId = computed(() => playerState.playFrom === "replay" ? getCurrentTrack()?.sessionId : null);
const pending = ref<string>();
let sessionRequest: AbortController | undefined;
function cancelSession() {
  sessionRequest?.abort();
  sessionRequest = undefined;
  pending.value = undefined;
}
function playAll() {
  cancelSession();
  void fm("playQueue", items.value);
}
async function playSession(id: string, name: string) {
  cancelSession();
  if (replayId.value === id) return fm("togglePlay");
  const controller = new AbortController();
  sessionRequest = controller;
  pending.value = id;
  try {
    const detail = await fetchSessionDetail(id, { signal: controller.signal });
    if (controller.signal.aborted) return;
    const queue = detail.performances.filter(isPerformanceAudioPlayable);
    if (queue.length) void fm("playQueue", queue, firstReplayTrackIndex(queue), { from: "replay" });
    else void fm("notify", `${name}没有可播放的演唱`);
  } catch {
    if (!controller.signal.aborted) void fm("notify", "曲目加载失败，请重试");
  } finally {
    if (sessionRequest === controller) cancelSession();
  }
}
function showPlaylists() {
  if (category.value === "official") openRadioDetail("playlist", OFFICIAL_PLAYLIST_ID);
  else openRadioTab("playlists");
}

onDeactivated(cancelSession);
onBeforeUnmount(() => {
  request.abort();
  cancelSession();
});
</script>

<template>
  <LoadState v-if="failed" class="failed" error text="电台加载失败" action="重试" @action="loadHome" />
  <div v-else class="home">
    <section aria-label="选歌">
      <header class="picks-head">
        <h2 aria-live="polite">{{ title }}</h2>
        <div class="filters" role="group" aria-label="按曲风或情绪选歌">
          <RadioPicker
            label="曲风" :options="genres" :value="genre" clearable grid
            @pick="choose({ kind: 'genre', value: $event })" @clear="choose(FEATURED)"
          />
          <RadioPicker
            label="情绪" :options="moods" :value="mood" clearable
            @pick="choose({ kind: 'mood', value: $event })" @clear="choose(FEATURED)"
          />
        </div>
        <div class="actions">
          <button type="button" class="ui-btn primary small" :disabled="status !== 'ready' || !items.length" @click="playAll">
            <Icon name="play" :size="15" />播放全部
          </button>
          <button type="button" class="ui-btn small" :disabled="status !== 'ready' || items.length < PICK_LIMIT" @click="shuffle">
            <Icon name="refresh" :size="14" />换一批
          </button>
          <button type="button" class="ui-btn small ghost" @click="openRadioTab('songs', pickPreset(pick))">在曲库里看全部</button>
        </div>
      </header>
      <TrackSkeleton v-if="status === 'loading'" compact />
      <LoadState v-else-if="status === 'failed'" error text="这组歌没加载出来" action="重试" @action="retry" />
      <LoadState v-else-if="!items.length" text="这一类暂时没有能播放的歌" />
      <TrackList
        v-else class="picks" :style="{ '--rows': Math.ceil(items.length / 2) }"
        :items="items" :label="title" compact @play="cancelSession"
      />
    </section>

    <Shelf v-if="home?.days.length" title="那年今天" :item-width="292" :gap="14">
      <button
        v-for="day in home.days" :key="day.key" type="button" class="ticket-btn"
        @click="openRadioDetail(day.detail.kind, day.detail.id)"
      >
        <RadioTicket
          :title="day.title" :sub="day.members.join('、')" :date="day.items[0]?.date" :seed="day.detail.id" :cover="day.cover"
        >
          <span class="ticket-count"><span class="num">{{ day.items.length }}</span> 首</span>
        </RadioTicket>
      </button>
    </Shelf>

    <Shelf v-if="home?.sessions.length" title="最近的场次" link="全部场次" :item-width="196" :gap="14" @link="openRadioTab('sessions')">
      <article v-for="session in home.sessions" :key="session.id" class="session">
        <button type="button" class="card" @click="openRadioDetail('session', session.id)">
          <CoverCard :url="sessionCoverUrl(session)" :seed="session.id" />
          <b :class="{ active: replayId === session.id }" :title="session.name">{{ session.name }}</b>
          <span class="singers">{{ session.members.join("、") || session.hostMember }}</span>
          <span class="meta"><span class="num">{{ session.date }}</span> · <span class="num">{{ session.songCount }}</span> 首</span>
        </button>
        <button
          type="button" class="ui-btn small play" :class="{ primary: replayId === session.id }"
          :title="replayId === session.id && playerState.isPlaying ? '暂停' : '播放'"
          :aria-label="(replayId === session.id && playerState.isPlaying ? '暂停' : '播放') + session.name"
          :disabled="pending === session.id" @click="playSession(session.id, session.name)"
        ><Icon :name="pending === session.id ? 'refresh' : replayId === session.id && playerState.isPlaying ? 'pause' : 'play'" :size="16" /></button>
      </article>
    </Shelf>

    <Shelf v-if="home?.members.length" title="成员" :item-width="96" :gap="10" fit>
      <button
        v-for="member in home.members" :key="member.name" type="button" class="card member"
        @click="openRadioDetail('member', member.name)"
      >
        <Cover :url="member.avatarUrl" class="portrait" />
        <b>{{ member.name }}</b>
        <span class="meta"><span class="num">{{ formatNumber(member.performanceCount) }}</span> 次演唱</span>
      </button>
    </Shelf>

    <Shelf
      v-if="home && group" class="lists" title="歌单"
      :link="group.id === 'works' ? undefined : '查看歌单'" :item-width="140" :gap="14" @link="showPlaylists"
    >
      <template #head>
        <HomeChips v-model="category" :options="home.groups" label="歌单分类" />
      </template>
      <button
        v-for="card in group.cards" :key="`${group.id}:${card.key}`" type="button" class="card album"
        @click="openRadioDetail(card.detail.kind, card.detail.id)"
      >
        <CoverCard :url="card.cover" :seed="card.key" :ratio="1" />
        <b :title="card.title">{{ card.title }}</b>
        <span class="meta">
          <template v-for="(part, i) in numParts(card.sub)" :key="i">
            <span v-if="part.num" class="num">{{ part.text }}</span>
            <template v-else>{{ part.text }}</template>
          </template>
        </span>
      </button>
    </Shelf>
  </div>
</template>

<style scoped>
.home { display: flex; flex-direction: column; gap: 22px; }
.failed { box-sizing: border-box; min-height: 100%; justify-content: center; }

.picks-head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; min-width: 0; }
.picks-head h2 {
  margin: 0; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  font: 800 var(--fs-section)/1.2 var(--font); color: var(--ink);
}
.filters, .actions { display: flex; align-items: center; gap: 8px; flex: none; }
.actions { margin-left: auto; }
.picks.compact { grid-auto-flow: column; grid-template-rows: repeat(var(--rows), auto); grid-template-columns: repeat(2, minmax(0, 1fr)); }

.num { font-family: var(--font-latin); font-weight: 800; font-variant-numeric: tabular-nums; }

.ticket-btn {
  display: flex; align-items: stretch; width: 100%; height: 100%; padding: 0; border: 0;
  background: none; text-align: left; cursor: pointer; border-radius: var(--radius-m);
}
.ticket-btn :deep(.radio-ticket) { flex: 1; width: 100%; }
.ticket-count { margin-top: auto; font: 700 var(--fs-caption)/1 var(--font); color: var(--ink-3); }
.ticket-count .num { font-size: var(--fs-body); color: var(--coral-ink); }

.card {
  display: flex; flex-direction: column; align-items: stretch; gap: 3px; width: 100%; padding: 0; border: 0;
  background: none; text-align: left; cursor: pointer; color: var(--ink-2); font: 500 var(--fs-label)/1.45 var(--font);
  border-radius: var(--radius-m);
}
.card > :deep(.cover-card) { margin-bottom: 6px; }
.card b, .card > span:not(.radio-cover):not(.cover-card) { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.card b { font-size: var(--fs-strong); font-weight: 800; color: var(--ink); }
.card b.active { color: var(--coral-ink); }
.meta { color: var(--ink-3); }
.meta .num { font-size: var(--fs-body); }

.session { position: relative; }
.session .singers, .session .meta { padding-right: 34px; }
.play { position: absolute; right: 0; bottom: 2px; width: 28px; padding: 0; }

.card.member { text-align: center; align-items: center; }
.portrait {
  width: min(76px, 100%); aspect-ratio: 1; border-radius: 50%; margin-bottom: 6px;
  transition: translate var(--dur-fast) var(--ease-out);
}
.member:hover .portrait, .member:focus-visible .portrait { translate: 0 -2px; }

@media (prefers-reduced-motion: reduce) {
  .portrait { transition: none; }
  .member:hover .portrait, .member:focus-visible .portrait { translate: none; }
}
</style>
