<script setup lang="ts">
// The player bar at the bottom of the radio page: the track with its favorite key on the left, the transport and the progress in the middle,
// and controls on the right for now playing, lyrics, volume and the queue. While
// listening together the song is the room's: the keys that would move it are off, but for the next key under an own
// request, and pausing only quiets this machine.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { formatPerformanceMembers, hasUncertainMembers } from "../../fm/asfm";
import { fmCoverUrl } from "../../fm/api";
import { isFavorite } from "../../fm/favorites-store";
import { audioOutputSuspended, audioResumeFailed, currentTrack, effectiveDuration, hasPlayableSource } from "../../fm/playback";
import { fmClock, formatPlayerTime, playerState } from "../../fm/player-store";
import LyricsSwitches from "../../radio/LyricsSwitches.vue";
import { openFeedback } from "../../radio/feedback";
import { openRadioDetail, radioLayers } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { myTurn, together } from "../../radio/together";
import { isRelease } from "../../radio/trackText";
import { youId } from "../../stores/room";
import { settings } from "../../stores/settings";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";
import NowVolume from "./NowVolume.vue";

const track = computed(() => currentTrack.value);
const following = computed(() => together.joined);
const FOLLOWING_HINT = "一起听时按点歌顺序播放";
const canSkip = computed(() => !following.value || myTurn(youId.value));
const skipTitle = computed(() => (!following.value ? "下一首" : canSkip.value ? "切掉我点的这首" : "只能切掉自己点的歌"));

// ---- progress: scrubbed here, sent to the desk on release
const scrub = ref<number | null>(null);
const duration = computed(() => effectiveDuration.value);
const position = computed(() => Math.min(scrub.value ?? fmClock.currentTimeSec, duration.value || Infinity));
const progress = computed(() => (duration.value > 0 ? `${Math.min(100, (position.value / duration.value) * 100)}%` : "0%"));
function onScrub(e: Event) {
  scrub.value = (e.target as HTMLInputElement).valueAsNumber;
}
function commitScrub(e: Event) {
  const at = (e.target as HTMLInputElement).valueAsNumber;
  scrub.value = null;
  if (Number.isFinite(at)) void fm("seekTo", at);
}

// ---- errors in place of the progress. `failed`: the song itself does not play, which its feedback key reports.
const notice = computed<{ text: string; key?: string; run?: () => void; failed?: boolean } | null>(() => {
  if (playerState.error) return { text: playerState.error, key: "重试", run: () => void fm("retryPlayback"), failed: true };
  if (audioOutputSuspended.value && playerState.isPlaying) {
    return { text: audioResumeFailed.value ? "音频输出恢复失败" : "音频输出已暂停", key: "恢复音频", run: () => void fm("resumeAudioOutput") };
  }
  if (track.value && !hasPlayableSource.value) return { text: "这首歌暂无可播音源", failed: true };
  return null;
});

const playLabel = computed(() => (playerState.isPlaying ? "暂停" : "播放"));
function setMode(mode: "shuffle" | "repeat-one") {
  void fm("setPlayMode", playerState.playMode === mode ? "list" : mode);
}

// ---- lyrics popover
const lyricsWrap = ref<HTMLElement>();
const lyricsKey = ref<HTMLButtonElement>();
const lyricsOpen = ref(false);
const lyricsOn = computed(() => settings.fmDeskLyrics || settings.fmPetLyrics);

function onLyricsDown(e: PointerEvent) {
  if (lyricsWrap.value?.contains(e.target as Node)) return;
  lyricsOpen.value = false;
}
function onLyricsKey(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  lyricsOpen.value = false;
  lyricsKey.value?.focus();
}
watch(lyricsOpen, (open) => {
  document.removeEventListener("pointerdown", onLyricsDown, true);
  window.removeEventListener("keydown", onLyricsKey, true);
  if (!open) return;
  document.addEventListener("pointerdown", onLyricsDown, true);
  window.addEventListener("keydown", onLyricsKey, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onLyricsDown, true);
  window.removeEventListener("keydown", onLyricsKey, true);
});

const favorite = computed(() => !!track.value && isFavorite(track.value.id));
</script>

<template>
  <section v-if="track" class="player-bar" aria-label="电台播放器">
    <div class="left">
      <button type="button" class="cover-key" title="正在播放" aria-label="正在播放" @click="radioLayers.nowPlaying = true">
        <Cover :url="fmCoverUrl(track)" size="sm" />
      </button>
      <div class="meta">
        <div class="line">
          <button type="button" class="title" @click="radioLayers.nowPlaying = true">{{ track.title }}</button>
          <button
            type="button" class="ui-btn small ghost key star" :class="{ on: favorite }" :title="favorite ? '取消收藏' : '收藏'"
            :aria-label="favorite ? '取消收藏' : '收藏'" :aria-pressed="favorite" @click="fm('toggleFavorite', track)"
          ><Icon name="star5" :size="16" /></button>
          <span v-if="following" class="ui-tag">一起听</span>
          <span v-else-if="playerState.playFrom === 'replay'" class="ui-tag">录播</span>
        </div>
        <div class="line sub">
          <span v-if="!hasUncertainMembers(track)" class="members">{{ formatPerformanceMembers(track) }}</span>
          <button v-if="track.sessionId && track.date" type="button" class="date" @click="openRadioDetail('session', track.sessionId)">
            {{ track.date }}
          </button>
          <span v-else-if="track.date" class="date">{{ isRelease(track) ? `发行于 ${track.date}` : track.date }}</span>
        </div>
      </div>
    </div>

    <div class="center">
      <div class="transport">
        <button
          type="button" class="ui-btn small ghost key" :class="{ on: playerState.playMode === 'shuffle' }"
          :title="following ? FOLLOWING_HINT : '随机播放'" aria-label="随机播放" :aria-pressed="playerState.playMode === 'shuffle'"
          :disabled="following" @click="setMode('shuffle')"
        ><Icon name="shuffle" :size="16" /></button>
        <button
          type="button" class="ui-btn small ghost key" :title="following ? FOLLOWING_HINT : '上一首'" aria-label="上一首"
          :disabled="following" @click="fm('prevTrack')"
        ><Icon name="prev" :size="16" /></button>
        <button
          type="button" class="ui-btn primary play" :title="playLabel" :aria-label="playLabel" :aria-busy="playerState.isLoading"
          :disabled="!hasPlayableSource" @click="fm('togglePlay')"
        ><Icon :name="playerState.isPlaying ? 'pause' : 'play'" :size="18" /></button>
        <button
          type="button" class="ui-btn small ghost key" :title="skipTitle" aria-label="下一首"
          :disabled="!canSkip" @click="fm('nextTrack')"
        ><Icon name="skip" :size="16" /></button>
        <button
          type="button" class="ui-btn small ghost key" :class="{ on: playerState.playMode === 'repeat-one' }"
          :title="following ? FOLLOWING_HINT : '单曲循环'" aria-label="单曲循环" :aria-pressed="playerState.playMode === 'repeat-one'"
          :disabled="following" @click="setMode('repeat-one')"
        ><Icon name="repeat-one" :size="16" /></button>
      </div>
      <div v-if="notice" class="notice" role="status">
        <span>{{ notice.text }}</span>
        <button v-if="notice.key" type="button" class="ui-btn small" @click="notice.run?.()">{{ notice.key }}</button>
        <button
          v-if="notice.failed" type="button" class="ui-btn small" @click="openFeedback({ topic: 'track', track, kind: 'playback' })"
        >反馈</button>
      </div>
      <div v-else class="progress">
        <time>{{ formatPlayerTime(position) }}</time>
        <input
          class="ui-range" type="range" min="0" :max="duration || 0" step="0.1" :value="position" :style="{ '--fill': progress }"
          aria-label="播放进度" :aria-valuetext="`${formatPlayerTime(position)} / ${formatPlayerTime(duration)}`"
          :disabled="duration <= 0 || !hasPlayableSource || following" :title="following ? FOLLOWING_HINT : undefined"
          @input="onScrub" @change="commitScrub" @blur="scrub = null"
        />
        <time>{{ formatPlayerTime(duration) }}</time>
      </div>
    </div>

    <div class="right">
      <button
        type="button" class="ui-btn small ghost key" :class="{ on: radioLayers.nowPlaying }" title="正在播放" aria-label="正在播放"
        :aria-pressed="radioLayers.nowPlaying" @click="radioLayers.nowPlaying = !radioLayers.nowPlaying"
      ><Icon name="menu" :size="16" /></button>

      <NowVolume above />

      <div ref="lyricsWrap" class="lyrics-ctl">
        <button
          ref="lyricsKey" type="button" class="ui-btn small ghost key word" :class="{ on: lyricsOn }"
          title="歌词" aria-label="歌词" :aria-pressed="lyricsOn" aria-haspopup="menu" :aria-expanded="lyricsOpen"
          @click="lyricsOpen = !lyricsOpen"
        >词</button>
        <Transition name="lyrics-pop">
          <div v-if="lyricsOpen" class="lyrics-pop" role="menu" aria-label="歌词">
            <LyricsSwitches />
          </div>
        </Transition>
      </div>

      <button
        type="button" class="ui-btn small ghost key" :class="{ on: radioLayers.queue }" title="播放队列" aria-label="播放队列"
        :aria-pressed="radioLayers.queue" @click="radioLayers.queue = !radioLayers.queue"
      ><Icon name="queue" :size="16" /></button>
    </div>
  </section>
</template>

<style scoped>
.player-bar {
  position: relative; z-index: 7; flex: none; height: 72px; box-sizing: border-box; padding: 0 16px;
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 1.3fr) minmax(0, 1fr); align-items: center; gap: 16px;
  background: var(--surface); --paper: 1; color: var(--ink);
  box-shadow: 0 -1px 0 rgba(var(--shadow-rgb), 0.06), 0 -8px 20px -16px rgba(var(--shadow-rgb), 0.4);
}
.left { display: flex; align-items: center; gap: 12px; min-width: 0; }
.cover-key { flex: none; width: 48px; height: 48px; padding: 0; border: 0; border-radius: var(--radius-s); background: none; cursor: pointer; }
.cover-key .radio-cover { width: 48px; height: 48px; }
.meta { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.line .ui-tag { flex: none; }
.line .star { flex: none; margin: -4px 0; }
.title {
  min-width: 0; padding: 0; border: 0; background: none; color: var(--ink); font: inherit; font-size: var(--fs-strong); font-weight: 800;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; text-align: left;
}
.title:hover { color: var(--coral-ink); }
.sub { font-size: var(--fs-label); color: var(--ink-3); }
.members { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.date {
  flex: none; padding: 0; border: 0; background: none; color: var(--ink-3);
  font: 800 var(--fs-label)/1 var(--font-latin); font-variant-numeric: tabular-nums;
}
.members:not(:empty) + .date::before { content: "·"; margin-right: 6px; font-family: var(--font); font-weight: 400; }
button.date { cursor: pointer; }
button.date:hover { color: var(--coral-ink); }
.center { display: flex; flex-direction: column; align-items: stretch; gap: 2px; min-width: 0; }
.transport { display: flex; align-items: center; justify-content: center; gap: 8px; }
.transport .key:disabled { opacity: 0.5; }
.key { width: 28px; padding: 0; }
.key.on { color: var(--coral-ink); }
.star.on :deep(path) { fill: currentColor; }
.play { width: 36px; height: 36px; padding: 0; border-radius: 50%; }
.progress { display: flex; align-items: center; gap: 8px; }
.progress time { flex: none; min-width: 38px; font: 800 var(--fs-caption)/1 var(--font-latin); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.progress time:last-child { text-align: right; }
.progress .ui-range { flex: 1; height: 16px; }
.notice { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 28px; font-size: var(--fs-label); color: var(--bad-ink); }
.notice .ui-btn { flex: none; }
.notice span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.right { display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
.word { font-size: var(--fs-body); font-weight: 800; }
.lyrics-ctl { position: relative; }
.lyrics-pop {
  position: absolute; right: 0; bottom: calc(100% + 10px); min-width: 176px; padding: 4px 12px;
  display: flex; flex-direction: column;
  border-radius: var(--radius-m); background: var(--surface); --paper: 1; color: var(--ink);
  box-shadow: var(--shadow-paper);
}
.lyrics-pop-enter-active, .lyrics-pop-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
}
.lyrics-pop-enter-from, .lyrics-pop-leave-to { opacity: 0; transform: translateY(4px); }
@media (prefers-reduced-motion: reduce) {
  .lyrics-pop-enter-active, .lyrics-pop-leave-active { transition: opacity var(--dur-fast) ease; }
  .lyrics-pop-enter-from, .lyrics-pop-leave-to { transform: none; }
}
</style>
