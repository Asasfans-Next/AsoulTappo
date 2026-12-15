<script setup lang="ts">
// The player bar at the bottom of the radio page (design section 6): the track on the left, the transport and the
// progress in the middle, the track's and the player's keys on the right. While listening together the song is the
// room's: the keys that would move it are off, and pausing only quiets this machine.
import { computed, onBeforeUnmount, ref } from "vue";
import { formatPerformanceMembers, isPerformanceAudioPlayable, type PerformanceDTO } from "../../fm/asfm";
import { fmCoverUrl } from "../../fm/api";
import { isFavorite } from "../../fm/favorites-store";
import { audioOutputSuspended, audioResumeFailed, currentTrack, effectiveDuration, hasPlayableSource } from "../../fm/playback";
import { fmClock, formatPlayerTime, playerState } from "../../fm/player-store";
import { workPerformances } from "../../fm/versions";
import { openRadioDetail, radioLayers } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { together } from "../../radio/together";
import { VERSION_TYPE_LABELS } from "../../radio/trackText";
import { settings } from "../../stores/settings";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";
import RadioMenu, { type RadioMenuItem } from "./RadioMenu.vue";

const track = computed(() => currentTrack.value);
const following = computed(() => together.joined);
const FOLLOWING_HINT = "一起听时按点歌顺序播放";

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

// ---- errors in place of the progress
const notice = computed<{ text: string; key?: string; run?: () => void } | null>(() => {
  if (playerState.error) return { text: playerState.error, key: "重试", run: () => void fm("retryPlayback") };
  if (audioOutputSuspended.value && playerState.isPlaying) {
    return { text: audioResumeFailed.value ? "音频输出恢复失败" : "音频输出已暂停", key: "恢复音频", run: () => void fm("resumeAudioOutput") };
  }
  if (track.value && !hasPlayableSource.value) return { text: "这首歌暂无可播音源" };
  return null;
});

const playLabel = computed(() => (playerState.isPlaying ? "暂停" : "播放"));
function setMode(mode: "shuffle" | "repeat-one") {
  void fm("setPlayMode", playerState.playMode === mode ? "list" : mode);
}

// ---- the track's other versions
const versionKey = ref<HTMLElement>();
const versionsOpen = ref(false);
const versions = ref<{ state: "loading" | "error" | "ready"; items: PerformanceDTO[] }>({ state: "loading", items: [] });
const versionCount = computed(() => track.value?.workPerformanceCount ?? 0);
async function loadVersions() {
  const t = track.value;
  if (!t) return;
  versions.value = { state: "loading", items: [] };
  try {
    const items = await workPerformances(t.workId);
    if (track.value?.id === t.id) versions.value = { state: "ready", items };
  } catch {
    if (track.value?.id === t.id) versions.value = { state: "error", items: [] };
  }
}
function toggleVersions() {
  versionsOpen.value = !versionsOpen.value;
  if (versionsOpen.value) void loadVersions();
}
const versionItems = computed<RadioMenuItem[]>(() => {
  const t = track.value;
  if (!t) return [];
  const v = versions.value;
  if (v.state === "loading") return [{ label: "加载中", disabled: true, run: () => {} }];
  const out: RadioMenuItem[] = [];
  if (v.state === "error") {
    out.push({ label: "加载失败，点这里重试", icon: "refresh", run: () => { versionsOpen.value = true; void loadVersions(); } });
  }
  for (const version of v.items.filter((p) => p.id !== t.id && isPerformanceAudioPlayable(p)).slice(0, 6)) {
    out.push({
      label: `${formatPerformanceMembers(version)} · ${version.date || "没有日期"} · ${VERSION_TYPE_LABELS[version.versionType]}`,
      icon: "play",
      disabled: following.value,
      run: () => void fm("playPerformance", version, { from: playerState.playFrom }),
    });
  }
  out.push({ label: `全部 ${versionCount.value} 个版本`, icon: "layers", run: () => openRadioDetail("work", t.workId) });
  return out;
});

// ---- the desktop lyrics key: on and off; locked, it offers to unlock first
const lyricsKey = ref<HTMLElement>();
const lyricsMenu = ref(false);
function onLyricsKey() {
  if (settings.fmDeskLyrics && settings.fmDeskLyricsLocked) {
    lyricsMenu.value = !lyricsMenu.value;
    return;
  }
  settings.fmDeskLyrics = !settings.fmDeskLyrics;
}
const lyricsItems: RadioMenuItem[] = [
  { label: "解锁桌面歌词", icon: "unlock", run: () => { settings.fmDeskLyricsLocked = false; } },
  { label: "关闭桌面歌词", icon: "close", run: () => { settings.fmDeskLyrics = false; } },
];
const lyricsTitle = computed(() => (settings.fmDeskLyrics ? (settings.fmDeskLyricsLocked ? "桌面歌词已锁定" : "关闭桌面歌词") : "桌面歌词"));

// ---- volume: the key mutes; held over, a slider rises above it
const volumeOpen = ref(false);
let volumeTimer: ReturnType<typeof setTimeout> | undefined;
const level = ref<number | null>(null);
const shownLevel = computed(() => level.value ?? (playerState.muted ? 0 : playerState.volume));
function volumeEnter() {
  clearTimeout(volumeTimer);
  volumeTimer = setTimeout(() => { volumeOpen.value = true; }, 300);
}
function volumeLeave() {
  clearTimeout(volumeTimer);
  volumeTimer = setTimeout(() => { volumeOpen.value = false; }, 200);
}
function onVolume(e: Event) {
  const v = (e.target as HTMLInputElement).valueAsNumber;
  level.value = v;
  if (playerState.muted && v > 0) void fm("toggleMute");
  void fm("setVolume", v);
}
onBeforeUnmount(() => clearTimeout(volumeTimer));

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
          <span v-if="following" class="ui-tag">一起听</span>
          <span v-else-if="playerState.playFrom === 'replay'" class="ui-tag">录播</span>
        </div>
        <div class="line sub">
          <span class="members">{{ formatPerformanceMembers(track) }}</span>
          <button v-if="track.sessionId && track.date" type="button" class="date" @click="openRadioDetail('session', track.sessionId)">
            {{ track.date }}
          </button>
          <span v-else-if="track.date" class="date">{{ track.date }}</span>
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
          type="button" class="ui-btn small ghost key" :title="following ? FOLLOWING_HINT : '下一首'" aria-label="下一首"
          :disabled="following" @click="fm('nextTrack')"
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
        type="button" class="ui-btn small ghost key star" :class="{ on: favorite }" :title="favorite ? '取消收藏' : '收藏'"
        :aria-label="favorite ? '取消收藏' : '收藏'" :aria-pressed="favorite" @click="fm('toggleFavorite', track)"
      ><Icon name="star5" :size="16" /></button>
      <button
        v-if="versionCount > 1" ref="versionKey" type="button" class="ui-btn small ghost key versions"
        :title="`其他版本（共 ${versionCount} 个）`" :aria-label="`其他版本，共 ${versionCount} 个`" aria-haspopup="menu"
        :aria-expanded="versionsOpen" @click="toggleVersions"
      ><Icon name="layers" :size="16" /><span class="count">{{ versionCount }}</span></button>
      <button
        ref="lyricsKey" type="button" class="ui-btn small ghost key word" :class="{ on: settings.fmDeskLyrics }" :title="lyricsTitle"
        aria-label="桌面歌词" :aria-pressed="settings.fmDeskLyrics" @click="onLyricsKey"
      >词<Icon v-if="settings.fmDeskLyrics && settings.fmDeskLyricsLocked" class="badge" name="lock" :size="10" /></button>
      <button
        type="button" class="ui-btn small ghost key" :class="{ on: radioLayers.queue }" title="播放队列" aria-label="播放队列"
        :aria-pressed="radioLayers.queue" @click="radioLayers.queue = !radioLayers.queue"
      ><Icon name="queue" :size="16" /></button>
      <div class="volume" @pointerenter="volumeEnter" @pointerleave="volumeLeave">
        <button
          type="button" class="ui-btn small ghost key" :title="playerState.muted ? '取消静音' : '静音'"
          :aria-label="playerState.muted ? '取消静音' : '静音'" @click="fm('toggleMute')"
        ><Icon :name="playerState.muted || !shownLevel ? 'mute' : 'sound'" :size="16" /></button>
        <Transition name="volume-pop">
          <div v-if="volumeOpen" class="volume-pop">
            <input
              class="ui-range" type="range" min="0" max="1" step="0.01" :value="shownLevel" aria-label="音量"
              :style="{ '--fill': `${shownLevel * 100}%` }" @input="onVolume" @change="level = null"
            />
          </div>
        </Transition>
      </div>
      <button
        type="button" class="ui-btn small ghost key" title="播放器设置" aria-label="播放器设置" @click="radioLayers.settings = true"
      ><Icon name="gear" :size="16" /></button>
    </div>

    <RadioMenu
      :open="versionsOpen" :anchor="versionKey" :items="versionItems" label="其他版本" :title="`${track.title} 的其他版本`"
      @close="versionsOpen = false"
    />
    <RadioMenu :open="lyricsMenu" :anchor="lyricsKey" :items="lyricsItems" label="桌面歌词" @close="lyricsMenu = false" />
  </section>
</template>

<style scoped>
.player-bar {
  position: relative; z-index: 7; flex: none; height: 72px; box-sizing: border-box; padding: 0 16px;
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 1.3fr) minmax(0, 1fr); align-items: center; gap: 16px;
  background: var(--surface); --paper: 1;
  box-shadow: 0 -1px 0 rgba(var(--shadow-rgb), 0.06), 0 -8px 20px -16px rgba(var(--shadow-rgb), 0.4);
}
.left { display: flex; align-items: center; gap: 12px; min-width: 0; }
.cover-key { flex: none; width: 48px; height: 48px; padding: 0; border: 0; border-radius: var(--radius-s); background: none; cursor: pointer; }
.cover-key .radio-cover { width: 48px; height: 48px; }
.meta { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.line .ui-tag { flex: none; }
.title {
  min-width: 0; padding: 0; border: 0; background: none; color: var(--ink); font: inherit; font-size: 14px; font-weight: 800;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; text-align: left;
}
.title:hover { color: var(--coral-ink); }
.sub { font-size: 12px; color: var(--ink-3); }
.members { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.date { flex: none; padding: 0; border: 0; background: none; font: inherit; color: var(--ink-3); }
.members:not(:empty) + .date::before { content: "·"; margin-right: 6px; }
button.date { cursor: pointer; }
button.date:hover { color: var(--coral-ink); }
.center { display: flex; flex-direction: column; align-items: stretch; gap: 2px; min-width: 0; }
.transport { display: flex; align-items: center; justify-content: center; gap: 8px; }
.key { width: 28px; padding: 0; }
.key.on { color: var(--coral-ink); }
.star.on :deep(path) { fill: currentColor; }
.play { width: 36px; height: 36px; padding: 0; border-radius: 50%; }
.progress { display: flex; align-items: center; gap: 8px; }
.progress time { flex: none; min-width: 38px; font: 700 11px/1 var(--font-latin); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.progress time:last-child { text-align: right; }
.progress .ui-range { flex: 1; height: 16px; }
.notice { display: flex; align-items: center; justify-content: center; gap: 8px; height: 22px; font-size: 12px; color: var(--bad-ink); }
.notice span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.notice .ui-btn { height: 22px; padding: 0 8px; }
.right { display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
.versions { width: auto; padding: 0 6px; gap: 2px; }
.count { font: 700 11px/1 var(--font-latin); }
.word { position: relative; font-size: 13px; font-weight: 800; }
.badge { position: absolute; right: 1px; bottom: 2px; }
.volume { position: relative; }
.volume-pop {
  position: absolute; left: 50%; bottom: calc(100% + 8px); width: 36px; height: 120px; transform: translateX(-50%);
  display: grid; place-items: center; border-radius: var(--radius-m);
  background: var(--surface); box-shadow: 0 8px 22px rgba(var(--shadow-rgb), 0.18);
}
.volume-pop .ui-range { width: 96px; transform: rotate(-90deg); }
.volume-pop-enter-active, .volume-pop-leave-active { transition: opacity 0.15s ease, transform 0.15s ease; }
.volume-pop-enter-from, .volume-pop-leave-to { opacity: 0; transform: translateX(-50%) translateY(4px); }
@media (prefers-reduced-motion: reduce) { .volume-pop-enter-active, .volume-pop-leave-active { transition: opacity 0.1s ease; } }
</style>
