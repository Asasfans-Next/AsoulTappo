<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, ref, shallowRef } from "vue";
import {
  fetchMembers, fetchOnThisDay, fetchPlaylistDetail, fetchPlaylists, fetchSessionDetail, fetchSessions,
  fetchSongFacets, fetchWorks, sessionCoverUrl,
} from "../../fm/api";
import { isPerformanceAudioPlayable, type SongGenre } from "../../fm/asfm";
import { getCurrentTrack, playerState } from "../../fm/player-store";
import { parseSessionTitle } from "../../fm/session-title";
import { formatNumber } from "../../fm/songs-state";
import { genreOptions, moodOptions } from "../../radio/catalog-filters";
import { firstReplayTrackIndex, groupTodayBySession, homeListGroups, OFFICIAL_PLAYLIST_ID } from "../../radio/home-lists";
import { openRadioDetail, openRadioTab } from "../../radio/nav";
import { FEATURED, PICK_LIMIT, pickPreset, pickTitle, usePicks } from "../../radio/picks";
import { fm } from "../../radio/remote";
import FilterChips from "../../ui/FilterChips.vue";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";
import RadioPicker from "./RadioPicker.vue";
import RadioState from "./RadioState.vue";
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
const mood = computed(() => pick.value.kind === "mood" ? pick.value.value : null);
const isGenre = (value: SongGenre) => pick.value.kind === "genre" && pick.value.value === value;
void loadHome();
void choose(FEATURED);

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
  <RadioState v-if="failed" class="failed" error text="电台加载失败" action="重试" @action="loadHome" />
  <div v-else class="home">
    <section aria-label="选歌">
      <div class="filters">
        <div class="genres ui-scroll" role="group" aria-label="按曲风选歌">
          <button
            type="button" class="ui-chip" :class="{ on: pick.kind === 'featured' }"
            :aria-pressed="pick.kind === 'featured'" @click="choose(FEATURED)"
          >精选</button>
          <button
            v-for="{ value } in genres" :key="value" type="button" class="ui-chip" :class="{ on: isGenre(value) }"
            :aria-pressed="isGenre(value)" @click="choose(isGenre(value) ? FEATURED : { kind: 'genre', value })"
          >{{ value }}</button>
        </div>
        <RadioPicker
          label="情绪" :options="moods" :value="mood" clearable
          @pick="choose({ kind: 'mood', value: $event })" @clear="choose(FEATURED)"
        />
      </div>
      <header class="actions">
        <h2 aria-live="polite">{{ title }}</h2>
        <button type="button" class="ui-btn primary small" :disabled="status !== 'ready' || !items.length" @click="playAll">
          <Icon name="play" :size="15" />播放全部
        </button>
        <button type="button" class="ui-btn small" :disabled="status !== 'ready' || items.length < PICK_LIMIT" @click="shuffle">
          <Icon name="refresh" :size="14" />换一批
        </button>
        <button type="button" class="ui-btn small ghost" @click="openRadioTab('songs', pickPreset(pick))">在曲库里看全部</button>
      </header>
      <TrackSkeleton v-if="status === 'loading'" compact />
      <RadioState v-else-if="status === 'failed'" error text="这组歌没加载出来" action="重试" @action="retry" />
      <RadioState v-else-if="!items.length" text="这一类暂时没有能播放的歌" />
      <TrackList
        v-else class="picks" :style="{ '--rows': Math.ceil(items.length / 2) }"
        :items="items" :label="title" compact @play="cancelSession"
      />
    </section>

    <Shelf v-if="home?.days.length" title="那年今天">
      <article v-for="day in home.days" :key="day.key" class="day">
        <button type="button" class="card" @click="openRadioDetail(day.detail.kind, day.detail.id)">
          <Cover :url="day.cover" class="frame" />
          <b>{{ day.title }}</b>
          <span class="facts">
            <strong>{{ day.year }} 年</strong><span>{{ day.members.join("、") }}</span>{{ day.items.length }} 首
          </span>
        </button>
        <TrackList
          class="preview" compact lead="index" :items="day.items.slice(0, 3)" :label="day.year + ' 年今天的歌'"
          :queue-items="day.items" @play="cancelSession"
        />
      </article>
    </Shelf>

    <Shelf v-if="home?.sessions.length" title="最近的场次" link="全部场次" @link="openRadioTab('sessions')">
      <article v-for="session in home.sessions" :key="session.id" class="session">
        <button type="button" class="card" @click="openRadioDetail('session', session.id)">
          <Cover :url="sessionCoverUrl(session)" class="frame" />
          <b :class="{ active: replayId === session.id }">{{ session.name }}</b>
          <span class="singers">{{ session.members.join("、") || session.hostMember }}</span>
          <span>{{ session.date }} · {{ session.songCount }} 首</span>
        </button>
        <button
          type="button" class="ui-btn small play" :class="{ primary: replayId === session.id }"
          :title="replayId === session.id && playerState.isPlaying ? '暂停' : '播放'"
          :aria-label="(replayId === session.id && playerState.isPlaying ? '暂停' : '播放') + session.name"
          :disabled="pending === session.id" @click="playSession(session.id, session.name)"
        ><Icon :name="pending === session.id ? 'refresh' : replayId === session.id && playerState.isPlaying ? 'pause' : 'play'" :size="16" /></button>
      </article>
    </Shelf>

    <Shelf v-if="home?.members.length" title="成员">
      <button
        v-for="member in home.members" :key="member.name" type="button" class="card member"
        @click="openRadioDetail('member', member.name)"
      >
        <Cover :url="member.avatarUrl" class="portrait" />
        <b>{{ member.name }}</b>
        <span>{{ formatNumber(member.performanceCount) }} 次演唱</span>
      </button>
    </Shelf>

    <Shelf
      v-if="home && group" :key="group.id" class="lists" title="歌单"
      :link="group.id === 'works' ? undefined : '查看歌单'" @link="showPlaylists"
    >
      <template #head>
        <div class="categories ui-scroll"><FilterChips v-model="category" :options="home.groups" label="歌单分类" /></div>
      </template>
      <button
        v-for="card in group.cards" :key="card.key" type="button" class="card album"
        @click="openRadioDetail(card.detail.kind, card.detail.id)"
      >
        <Cover :url="card.cover" class="square" />
        <b>{{ card.title }}</b>
        <span>{{ card.sub }}</span>
      </button>
    </Shelf>
  </div>
</template>

<style scoped>
.home { display: flex; flex-direction: column; gap: 20px; }
.failed { box-sizing: border-box; min-height: 100%; justify-content: center; }
.filters, .genres, .actions, .facts { display: flex; align-items: center; gap: 8px; }
.genres, .categories { min-width: 0; overflow-x: auto; padding: 4px 3px 7px; }
.genres { flex: 1; gap: 6px; }
.genres .ui-chip { flex: none; }
.actions { margin: 8px 0 10px; }
.actions h2 { margin: 0 auto 0 0; font: 800 var(--fs-section) var(--font); }
.picks.compact { grid-auto-flow: column; grid-template-rows: repeat(var(--rows), auto); grid-template-columns: repeat(2, minmax(0, 1fr)); }
.card {
  display: flex; flex-direction: column; align-items: stretch; gap: 3px; width: 100%; padding: 0; border: 0;
  background: none; text-align: left; cursor: pointer; color: var(--ink-2); font: 500 var(--fs-label)/1.45 var(--font);
  border-radius: var(--radius-m); transition: transform var(--dur-fast);
}
.card:hover { transform: translateY(-1px); }
.card:hover .radio-cover { filter: brightness(1.05); }
.frame, .square, .portrait { border-radius: var(--radius-m); margin-bottom: 5px; }
.frame { width: 100%; aspect-ratio: 16 / 9; }
.card b, .card > span:not(.radio-cover), .facts span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.card b { font-size: var(--fs-strong); color: var(--ink); }
.card b.active, .facts strong { color: var(--coral-ink); }
.day { width: 244px; }
.facts span { flex: 1; }
.preview.compact { grid-template-columns: minmax(0, 1fr); gap: 0; margin-top: 4px; }
.preview :deep(.track) { grid-template-columns: 28px minmax(0, 1fr) auto; min-height: 36px; padding: 0; gap: 3px; }
.session { position: relative; width: 200px; }
.singers { padding-right: 36px; }
.play { position: absolute; right: 2px; bottom: 4px; width: 28px; padding: 0; }
.card.member { width: calc((100% - 48px) / 5); text-align: center; align-items: center; }
.portrait { width: 76px; height: 76px; border-radius: 50%; }
.lists :deep(.head) { flex-wrap: wrap; }
.categories { order: 1; flex-basis: 100%; }
.album { width: 144px; }
.square { width: 144px; height: 144px; }
</style>
