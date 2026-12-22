<script setup lang="ts">
// Listening together on the room page (design section 9, as LEN ruled it): what the room plays, who asked for it and
// how far it is, the songs asked for after it and who is listening; a key to join or leave, and one to the radio to
// ask for songs. Nobody steers: the progress is shown, not dragged, and only whoever asked for the song cuts it short.
import { computed, onBeforeUnmount, ref } from "vue";
import { formatPerformanceMembers, hasUncertainMembers } from "../../fm/asfm";
import { fmCoverUrl } from "../../fm/api";
import { openRadioTab } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { myRequests, myTurn, together, togetherPositionSec } from "../../radio/together";
import { formatClock } from "../../radio/trackText";
import { members, youId } from "../../stores/room";
import { ui } from "../../stores/ui";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";

const now = ref(Date.now());
const tick = setInterval(() => { now.value = Date.now(); }, 1000);
onBeforeUnmount(() => clearInterval(tick));

const current = computed(() => {
  const c = together.current;
  if (!c) return null;
  return { entry: c.entry, track: together.tracks[c.entry.performanceId] ?? null };
});
const position = computed(() => togetherPositionSec(now.value));
const length = computed(() => (current.value ? current.value.entry.durationMs / 1000 : 0));
const upNext = computed(() => together.queue.slice(0, 3).map((entry) => ({ entry, track: together.tracks[entry.performanceId] ?? null })));
const listeners = computed(() => together.listeners.map((id) => members.get(id)).filter((m) => !!m));
const mine = computed(() => myRequests(youId.value));

function nick(id: string) {
  return id === youId.value ? "我" : (members.get(id)?.nick ?? "");
}
function character(id: string) {
  return members.get(id)?.character ?? "";
}
function pickSongs() {
  ui.page = "fm";
  openRadioTab("songs");
}
</script>

<template>
  <section data-rise>
    <h4 class="ui-label"><span>一起听</span><small v-if="together.listeners.length">{{ together.listeners.length }} 人在听</small></h4>
    <div class="together ui-frame">
      <div v-if="current" class="now">
        <Cover :url="current.track ? fmCoverUrl(current.track) : null" size="sm" />
        <div class="what">
          <b>{{ current.track?.title ?? "这首歌暂时放不了" }}</b>
          <span v-if="current.track && !hasUncertainMembers(current.track)">{{ formatPerformanceMembers(current.track) }}</span>
          <div class="bar" role="progressbar" aria-label="播放进度" :aria-valuenow="Math.round(position)" :aria-valuemax="Math.round(length)">
            <i :style="{ width: `${length ? Math.min(100, (position / length) * 100) : 0}%` }"></i>
          </div>
          <small class="times"><span>{{ formatClock(position) }}</span><span>{{ formatClock(length) }}</span></small>
        </div>
        <span class="by" :title="`${nick(current.entry.by)} 点的`">
          <CharacterAvatar v-if="character(current.entry.by)" :character="character(current.entry.by)" :size="26" />
          <small>{{ nick(current.entry.by) }}</small>
        </span>
        <button
          v-if="together.joined && myTurn(youId)" type="button" class="ui-btn small ghost" @click="fm('listenWithdraw', current.entry.id)"
        >切歌</button>
      </div>
      <p v-else class="quiet">还没有人点歌，加入后去电台点一首</p>

      <ol v-if="upNext.length" class="next">
        <li v-for="{ entry, track } in upNext" :key="entry.id">
          <span class="title">{{ track?.title ?? "这首歌暂时放不了" }}</span>
          <span class="who">{{ nick(entry.by) }}</span>
        </li>
        <li v-if="together.queue.length > upNext.length" class="more">还有 {{ together.queue.length - upNext.length }} 首</li>
      </ol>

      <footer>
        <span class="faces">
          <CharacterAvatar v-for="m in listeners" :key="m.id" :character="m.character" :size="24" :title="m.id === youId ? '我' : m.nick" />
        </span>
        <small v-if="together.joined" class="count">我点了 {{ mine }} / {{ together.perMember }} 首</small>
        <template v-if="together.joined">
          <button type="button" class="ui-btn small" @click="pickSongs"><Icon name="music" :size="14" />去点歌</button>
          <button type="button" class="ui-btn small ghost" @click="fm('listenLeave')">退出</button>
        </template>
        <button v-else type="button" class="ui-btn small primary" @click="fm('listenJoin')"><Icon name="sound" :size="14" />加入一起听</button>
      </footer>
    </div>
  </section>
</template>

<style scoped>
.together { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; }
.now { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 14px; }
.now:has(> .ui-btn) { grid-template-columns: auto minmax(0, 1fr) auto auto; }
.now .radio-cover { width: 96px; height: 54px; }
.what { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.what b, .what > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.what b { font-size: 14px; }
.what > span { font-size: 12px; color: var(--ink-3); }
.bar { height: 4px; margin-top: 4px; border-radius: 2px; background: var(--c-100); overflow: hidden; }
.bar i { display: block; height: 100%; background: var(--c-500); transition: width 1s linear; }
:root[data-theme="circus"] .bar i { background: var(--velvet); }
.times { display: flex; justify-content: space-between; font: 700 11px/1 var(--font-latin); color: var(--ink-3); }
.by { display: flex; flex-direction: column; align-items: center; gap: 3px; max-width: 64px; }
.by small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--ink-2); }
.quiet { margin: 0; font-size: 13px; color: var(--ink-3); }
.next { margin: 0; padding: 10px 0 0; border-top: 1px solid var(--c-100); list-style: none; display: flex; flex-direction: column; gap: 6px; counter-reset: next; }
.next li { display: flex; align-items: baseline; gap: 10px; font-size: 12px; }
.next li:not(.more)::before { counter-increment: next; content: counter(next); width: 14px; font: 800 11px/1 var(--font-latin); color: var(--ink-3); }
.next .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 700; }
.next .who { color: var(--ink-3); }
.next .more { color: var(--ink-3); padding-left: 24px; }
footer { display: flex; align-items: center; gap: 8px; }
.faces { flex: 1; display: flex; align-items: center; padding-left: 6px; min-height: 24px; }
.faces > * { margin-left: -6px; border-radius: 50%; box-shadow: 0 0 0 2px var(--surface); }
.count { font-size: 12px; color: var(--ink-3); margin-right: 4px; }
</style>
