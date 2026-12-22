<script setup lang="ts">
import { addTracks } from "../../radio/personal";
// The queue on a right-hand sheet highlights the current track above upcoming tracks and playback history.
// Upcoming tracks can be reordered by dragging or with Alt and the arrow keys. The shared queue shows each
// requester, a withdrawal key for the listener's own pending songs and one that cuts short their song playing.
import { computed, ref } from "vue";
import { formatDurationMs, formatPerformanceMembers, hasUncertainMembers, isPerformanceAudioPlayable, type PerformanceDTO } from "../../fm/asfm";
import { fmCoverUrl } from "../../fm/api";
import { playerState } from "../../fm/player-store";
import { radioLayers } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { together, type TogetherEntry } from "../../radio/together";
import { members, youId } from "../../stores/room";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";
import PlayingBars from "./PlayingBars.vue";
import RadioConfirm from "./RadioConfirm.vue";

const confirming = ref(false);
const drag = ref<number | null>(null);
const over = ref<number | null>(null);

const current = computed(() => playerState.queue[playerState.currentIndex]);
const upcoming = computed(() => playerState.queue.slice(playerState.currentIndex + 1).map((track, i) => ({ track, index: playerState.currentIndex + 1 + i })));
const history = computed(() => {
  const at = new Map(playerState.queue.map((track, index) => [track.id, { track, index }]));
  return playerState.playedTrackIds.flatMap((id) => {
    const entry = at.get(id);
    return entry && entry.index !== playerState.currentIndex ? [entry] : [];
  });
});

function move(from: number, to: number) {
  if (to <= playerState.currentIndex || to >= playerState.queue.length || from === to) return;
  void fm("moveUpcomingTrack", from, to);
}
function onDrop(index: number) {
  if (drag.value !== null) move(drag.value, index);
  drag.value = null;
  over.value = null;
}
function onRowKey(e: KeyboardEvent, index: number) {
  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  e.preventDefault();
  move(index, index + (e.key === "ArrowUp" ? -1 : 1));
}

// ---- the room's list
const roomRows = computed(() => {
  const rows: { entry: TogetherEntry; track?: PerformanceDTO; playing: boolean }[] = [];
  if (together.current) rows.push({ entry: together.current.entry, track: together.tracks[together.current.entry.performanceId], playing: true });
  for (const entry of together.queue) rows.push({ entry, track: together.tracks[entry.performanceId], playing: false });
  return rows;
});
function requester(id: string) {
  const m = members.get(id);
  return { nick: id === youId.value ? "我" : (m?.nick ?? ""), character: m?.character ?? "" };
}
</script>

<template>
  <aside class="queue" aria-label="播放队列">
    <header class="head">
      <h3>{{ together.joined ? "一起听的歌单" : "播放队列" }}</h3>
      <button v-if="!together.joined && current" type="button" class="ui-btn small ghost"
        @click="addTracks(playerState.queue.slice(playerState.currentIndex),'正在播放和接下来')">存为歌单</button>
      <button v-if="!together.joined" type="button" class="ui-btn small ghost" :disabled="!playerState.queue.length" @click="confirming = true">清空队列</button>
      <button type="button" class="ui-btn small ghost key" title="关闭" aria-label="关闭" @click="radioLayers.queue = false"><Icon name="close" :size="16" /></button>
    </header>

    <div class="body ui-scroll">
      <template v-if="together.joined">
        <ul class="rows">
          <li v-for="row in roomRows" :key="row.entry.id" class="row" :class="{ current: row.playing }">
            <span class="cover"><Cover :url="row.track ? fmCoverUrl(row.track) : null" size="xs" />
              <span v-if="row.playing" class="play-state"><PlayingBars :playing="playerState.isPlaying" /></span></span>
            <span class="meta">
              <b>{{ row.track?.title ?? "这首歌暂时放不了" }}</b>
              <small v-if="row.track && !hasUncertainMembers(row.track)">{{ formatPerformanceMembers(row.track) }}</small>
            </span>
            <span class="by" :title="`${requester(row.entry.by).nick} 点的`">
              <CharacterAvatar v-if="requester(row.entry.by).character" :character="requester(row.entry.by).character" :size="20" />
              <small>{{ requester(row.entry.by).nick }}</small>
            </span>
            <button
              v-if="row.entry.by === youId" type="button" class="ui-btn small ghost" @click="fm('listenWithdraw', row.entry.id)"
            >{{ row.playing ? "切歌" : "撤回" }}</button>
          </li>
          <li v-if="!roomRows.length" class="empty">还没有人点歌</li>
        </ul>
      </template>

      <template v-else>
        <section v-if="current">
          <h4>正在播放</h4>
          <ul class="rows">
            <li class="row current">
              <button type="button" class="ui-btn ghost cover" :aria-label="playerState.isPlaying ? '暂停' : '播放'" @click="fm('playIndex', playerState.currentIndex)">
                <Cover :url="fmCoverUrl(current)" size="xs" />
                <span class="play-state"><PlayingBars :playing="playerState.isPlaying" /></span>
              </button>
              <span class="meta">
                <b>{{ current.title }}</b>
                <small v-if="!hasUncertainMembers(current)">{{ formatPerformanceMembers(current) }}</small>
              </span>
              <time>{{ formatDurationMs(current.durationMs) }}</time>
              <button type="button" class="ui-btn small ghost key" title="从队列移除" aria-label="从队列移除" @click="fm('removeFromQueue', current.id)">
                <Icon name="close" :size="14" />
              </button>
            </li>
          </ul>
        </section>
        <section>
          <h4>接下来</h4>
          <ul class="rows">
            <li
              v-for="{ track, index } in upcoming" :key="track.id" class="row" :class="{ drop: over === index && drag !== index }"
              draggable="true" tabindex="0" :aria-label="track.title"
              @dragstart="drag = index" @dragend="drag = null; over = null" @dragover.prevent="over = index" @drop.prevent="onDrop(index)"
              @keydown="onRowKey($event, index)"
            >
              <button
                type="button" class="ui-btn ghost cover" :aria-label="`播放 ${track.title}`" :disabled="!isPerformanceAudioPlayable(track)"
                @click="fm('playIndex', index)"
              ><Cover :url="fmCoverUrl(track)" size="xs" /><span class="hover-play"><Icon name="play" :size="14" /></span></button>
              <span class="meta">
                <b>{{ track.title }}</b>
                <small v-if="!hasUncertainMembers(track)">{{ formatPerformanceMembers(track) }}</small>
              </span>
              <time>{{ formatDurationMs(track.durationMs) }}</time>
              <button type="button" class="ui-btn small ghost key" title="从队列移除" aria-label="从队列移除" @click="fm('removeFromQueue', track.id)">
                <Icon name="close" :size="14" />
              </button>
            </li>
            <li v-if="!upcoming.length" class="empty">队列里暂时没有其他歌曲</li>
          </ul>
        </section>
        <section v-if="history.length">
          <h4>播放历史</h4>
          <ul class="rows">
            <li v-for="{ track, index } in history" :key="track.id" class="row">
              <button type="button" class="ui-btn ghost cover" :aria-label="`播放 ${track.title}`" :disabled="!isPerformanceAudioPlayable(track)" @click="fm('playIndex', index)">
                <Cover :url="fmCoverUrl(track)" size="xs" /><span class="hover-play"><Icon name="play" :size="14" /></span>
              </button>
              <span class="meta">
                <b>{{ track.title }}</b>
                <small v-if="!hasUncertainMembers(track)">{{ formatPerformanceMembers(track) }}</small>
              </span>
              <time>{{ formatDurationMs(track.durationMs) }}</time>
              <button type="button" class="ui-btn small ghost key" title="从队列移除" aria-label="从队列移除" @click="fm('removeFromQueue', track.id)">
                <Icon name="close" :size="14" />
              </button>
            </li>
          </ul>
        </section>
      </template>
    </div>
    <RadioConfirm v-if="confirming" title="清空播放队列？" confirm="清空" danger @close="confirming = false" @confirm="fm('clearQueue')" />
  </aside>
</template>

<style scoped>
.queue {
  width: 320px; display: flex; flex-direction: column; background: var(--surface); --paper: 1; color: var(--ink);
  box-shadow: -10px 0 28px -18px rgba(var(--shadow-rgb), 0.5);
}
:root[data-theme="circus"] .queue {
  box-shadow: inset 1px 0 0 var(--rose-gold-edge), -10px 0 28px -18px rgba(var(--c-900-rgb), 0.35);
}
:root[data-theme="circus"] .row:focus-visible { outline-color: var(--rose-gold-edge); }
:root[data-theme="circus"] .row.drop { box-shadow: inset 0 2px 0 var(--c-700); }
.head { display: flex; align-items: center; gap: 6px; padding: 14px 12px 8px 18px; }
.head h3 { margin: 0 auto 0 0; font-size: var(--fs-number); font-weight: 800; }
.ui-btn.key { width: 28px; padding: 0; }
.body { flex: 1; min-height: 0; overflow-y: auto; padding: 0 10px 16px; }
section + section { margin-top: 16px; }
h4 { margin: 6px 8px; font-size: var(--fs-label); font-weight: 800; color: var(--ink-3); }
.rows { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.row {
  display: grid; grid-template-columns: 36px minmax(0, 1fr) 40px 28px; align-items: center; gap: 8px;
  box-sizing: border-box; min-height: 48px; padding: 6px 8px; border-radius: var(--radius-s);
  transition: background-color var(--dur-fast) var(--ease-out);
}
.row:has(.by) { grid-template-columns: 36px minmax(0, 1fr) auto auto; }
.row:focus-visible { outline: 2px solid var(--c-400); outline-offset: -2px; }
.row.current { background: var(--c-100); }
.row.drop { box-shadow: inset 0 2px 0 var(--c-500); }
.row[draggable="true"] { cursor: grab; }
.row .cover { position: relative; width: 36px; height: 36px; padding: 0; display: block; border-radius: var(--radius-s); }
.cover .radio-cover { width: 36px; height: 36px; }
.cover:disabled { cursor: default; opacity: 0.5; }
.play-state, .hover-play {
  position: absolute; inset: 0; display: grid; place-items: center; border-radius: var(--radius-s);
  background: color-mix(in srgb, var(--ink) 72%, transparent); color: var(--surface);
}
.hover-play { opacity: 0; transition: opacity var(--dur-fast) var(--ease-out); }
.cover:is(:hover, :focus-visible):not(:disabled) .hover-play { opacity: 1; }
.meta { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.meta b, .meta small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta b { font-size: var(--fs-body); line-height: 18px; }
.current .meta b { color: var(--coral-ink); }
.meta small { font-size: var(--fs-caption); line-height: 15px; color: var(--ink-3); }
time { font: 700 var(--fs-body)/1 var(--font-latin); font-variant-numeric: tabular-nums; text-align: right; color: var(--ink-3); }
.by { display: flex; align-items: center; gap: 4px; max-width: 84px; }
.by small { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-caption); color: var(--ink-2); }
.empty { padding: 14px 8px; font-size: var(--fs-label); color: var(--ink-3); }
@media (prefers-reduced-motion: reduce) {
  .ui-btn { transform: none; }
}
</style>
