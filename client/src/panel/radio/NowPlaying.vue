<script setup lang="ts">
// Now playing, over the radio page's content with the player bar left showing: the tilted cover card, title, source
// keycaps, video links, performance ticket with stacked other versions and a single up-next row on the left; lyrics on
// the right, the line being sung kept a little above the middle. A click on a line plays from it; its ⋯ (or a right
// click) finds the other versions that sing it. Volume, queue, settings and collapse sit in the top-right corner.
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { formatPerformanceMembers, hasUncertainMembers, type PerformanceDTO } from "../../fm/asfm";
import { fmCoverUrl } from "../../fm/api";
import { isFavorite } from "../../fm/favorites-store";
import { lyrics } from "../../fm/lyrics-state";
import { currentTrack, hasPerformanceVideo, SOURCE_LABELS } from "../../fm/playback";
import {
  fmClock, getPlaybackSourceTargets, performanceVideoBvid, playbackSource, playerState, resolveCurrentAudioTarget,
  selectPrimaryReplayAnchor, type AudioPlaybackTarget, type PlaybackSource,
} from "../../fm/player-store";
import { settings as fmSettings } from "../../fm/settings-store";
import { findLyricVersions, workPerformances, type LyricVersion } from "../../fm/versions";
import { openFeedback } from "../../radio/feedback";
import { openRadioDetail, radioLayers } from "../../radio/nav";
import { addTracks } from "../../radio/personal";
import { fm } from "../../radio/remote";
import { together } from "../../radio/together";
import { VERSION_TYPE_LABELS } from "../../radio/trackText";
import { openTrackVideo } from "../../radio/video";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";
import CoverCard from "./CoverCard.vue";
import NowTicketStack from "./NowTicketStack.vue";
import NowVolume from "./NowVolume.vue";
import RadioMenu, { type RadioMenuItem } from "./RadioMenu.vue";

const track = computed(() => currentTrack.value);
const following = computed(() => together.joined);

onMounted(() => void fm("panelLyrics", true));
onBeforeUnmount(() => void fm("panelLyrics", false));

// ---- sources: three keycaps (netease, bilibili, replay), plus studio when both netease targets exist
const targets = computed(() => (track.value ? getPlaybackSourceTargets(track.value) : []));
const sourceKeys = computed(() => {
  const byId = new Map(targets.value.map((target) => [playbackSource(target), target] as const));
  const studio = byId.get("netease_studio");
  const netease = byId.get("netease");
  const out: { id: PlaybackSource; label: string; target?: AudioPlaybackTarget }[] = [];
  if (byId.has("cdn")) out.push({ id: "cdn", label: SOURCE_LABELS.cdn, target: byId.get("cdn") });
  if (studio && netease) {
    out.push({ id: "netease_studio", label: "网易云精修", target: studio });
    out.push({ id: "netease", label: SOURCE_LABELS.netease, target: netease });
  } else if (studio) {
    out.push({ id: "netease_studio", label: "网易云精修", target: studio });
  } else {
    out.push({ id: "netease", label: SOURCE_LABELS.netease, target: netease });
  }
  out.push({ id: "bilibili", label: SOURCE_LABELS.bilibili, target: byId.get("bilibili") });
  out.push({ id: "replay", label: "录播", target: byId.get("replay") });
  return out;
});
const sourceNow = computed(() => {
  const t = track.value;
  const target = t ? resolveCurrentAudioTarget(t) : null;
  return target ? playbackSource(target) : null;
});
function pickSource(target?: AudioPlaybackTarget) {
  if (target) void fm("choosePlaybackSource", target);
}

// ---- other versions and next track
const versions = ref<{ id: string; state: "loading" | "error" | "ready"; items: PerformanceDTO[] }>({ id: "", state: "loading", items: [] });
async function loadVersions() {
  const t = track.value;
  if (!t) return;
  versions.value = { id: t.workId, state: "loading", items: [] };
  try {
    const items = await workPerformances(t.workId);
    if (track.value?.workId === t.workId) versions.value = { id: t.workId, state: "ready", items };
  } catch {
    if (track.value?.workId === t.workId) versions.value = { id: t.workId, state: "error", items: [] };
  }
}
watch(() => track.value?.workId, (id) => { if (id && id !== versions.value.id) void loadVersions(); }, { immediate: true });
function pickVersion(version: PerformanceDTO) {
  void fm("playPerformance", version, { from: playerState.playFrom });
}
// Shuffled or on repeat, the song after this one in the list is not the one that plays next.
const nextTrack = computed(() => (following.value || playerState.playMode !== "list"
  ? null : playerState.queue[playerState.currentIndex + 1] ?? null));

// ---- lyrics
const mode = computed(() => lyrics.mode.value);
const lines = computed(() => lyrics.parsed.value.lines);
const clock = ref(0);
const hasWords = computed(() => mode.value === "synced" && lines.value.some(line => line.words));
watch([() => fmClock.currentTimeSec, () => playerState.isPlaying, () => playerState.isLoading, hasWords],
  ([position, playing, loading, timed], _, cleanup) => {
    clock.value = position;
    if (!playing || loading || !timed) return;
    const at = performance.now();
    let frame = 0;
    function tick() {
      const delta = performance.now() - at;
      clock.value = position + Math.min(delta, 250) / 1000;
      if (delta < 250) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    cleanup(() => cancelAnimationFrame(frame));
  }, { immediate: true });
const active = computed(() => hasWords.value ? lyrics.lineAt(clock.value) : lyrics.activeLineIndex.value);
// Only the current line follows the frame clock. The rest of the page updates on line changes.
function ActiveWords() {
  const i = active.value;
  const ms = (clock.value - (lyrics.timeline.value[i] ?? 0)) * 1000;
  return lines.value[i]?.words?.map(([part, start, duration]) =>
    h("span", { class: ms < start ? "upcoming" : ms < start + duration ? "singing" : "" }, part));
}
const syncSource = computed(() => lyrics.syncSource.value);
const showStatic = ref(false);
const canSeek = (i: number) => mode.value === "synced" && lyrics.timeline.value[i] != null && !following.value;
const scroller = ref<HTMLElement>();
const manual = ref(false);
let manualTimer: ReturnType<typeof setTimeout> | undefined;
function follow() {
  const box = scroller.value;
  if (!box || manual.value || mode.value !== "synced") return;
  const line = box.querySelector<HTMLElement>(`[data-line="${Math.max(0, active.value)}"]`);
  if (!line) return;
  const top = box.scrollTop + line.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight * 0.27;
  box.scrollTo({ top: Math.max(0, top), behavior: reducedMotion.value ? "auto" : "smooth" });
}
watch([active, mode, () => track.value?.id], () => void nextTick(follow));
onMounted(() => void nextTick(follow));
function pauseFollow() {
  manual.value = true;
  clearTimeout(manualTimer);
  manualTimer = setTimeout(() => { manual.value = false; void nextTick(follow); }, 4000);
}
function backToLine() {
  clearTimeout(manualTimer);
  manual.value = false;
  void nextTick(follow);
}
function onLyricKey(e: KeyboardEvent) {
  if (["PageUp", "PageDown", "Home", "End"].includes(e.key)) pauseFollow();
}
function seekLine(i: number) {
  const time = lyrics.timeline.value[i];
  if (time == null || following.value) return;
  manual.value = false;
  void fm("seekTo", time);
  if (!playerState.isPlaying) void fm("togglePlay");
}
onBeforeUnmount(() => clearTimeout(manualTimer));

// ---- another version at this line
const picked = ref<{ index: number; anchor: HTMLElement; trackId: string } | null>(null);
const matches = ref<{ state: "loading" | "ready"; items: LyricVersion[]; failed: boolean }>({ state: "loading", items: [], failed: false });
async function findAt(index: number) {
  const t = track.value;
  if (!t) return;
  matches.value = { state: "loading", items: [], failed: false };
  try {
    const found = await findLyricVersions(t, lines.value, index);
    if (picked.value?.index === index && picked.value.trackId === t.id) matches.value = { state: "ready", items: found.matches, failed: found.failed };
  } catch {
    if (picked.value?.index === index) matches.value = { state: "ready", items: [], failed: true };
  }
}
function openVersions(index: number, anchor: HTMLElement) {
  if (following.value || !track.value) return;
  if (picked.value?.index === index) {
    picked.value = null;
    return;
  }
  picked.value = { index, anchor, trackId: track.value.id };
  void findAt(index);
}
function retryVersions() {
  const p = picked.value;
  if (!p) return;
  picked.value = null;
  void nextTick(() => openVersions(p.index, p.anchor));
}
watch(() => track.value?.id, () => { picked.value = null; });
const versionItems = computed<RadioMenuItem[]>(() => {
  const m = matches.value;
  if (m.state === "loading") return [{ label: "正在查找版本…", disabled: true, run: () => {} }];
  const out: RadioMenuItem[] = m.items.map((match) => ({
    label: [
      !hasUncertainMembers(match.track) && formatPerformanceMembers(match.track),
      match.track.date, VERSION_TYPE_LABELS[match.track.versionType],
    ].filter(Boolean).join(" · "),
    icon: "play",
    run: () => { manual.value = false; void fm("playVersionAt", match.track, match.target, match.time); },
  }));
  if (m.failed) out.push({ label: "有版本加载失败，重试", icon: "refresh", run: retryVersions });
  if (!m.items.length && !m.failed) out.push({ label: "没有其他版本唱到这一句", disabled: true, run: () => {} });
  return out;
});

const favorite = computed(() => !!track.value && isFavorite(track.value.id));
</script>

<template>
  <section v-if="track" class="now" aria-label="正在播放">
    <div class="head-keys">
      <NowVolume />
      <button
        type="button" class="ui-btn small ghost key" :class="{ on: radioLayers.queue }"
        title="播放队列" aria-label="播放队列" :aria-pressed="radioLayers.queue"
        @click="radioLayers.queue = true"
      ><Icon name="queue" :size="16" /></button>
      <button type="button" class="ui-btn small ghost key" title="播放器设置" aria-label="播放器设置" @click="radioLayers.settings = true">
        <Icon name="gear" :size="16" />
      </button>
      <button type="button" class="ui-btn small ghost key" title="收起" aria-label="收起" @click="radioLayers.nowPlaying = false">
        <Icon name="down" :size="16" />
      </button>
    </div>

    <div class="side ui-scroll">
      <CoverCard class="art" :url="fmCoverUrl(track)" :seed="track.id" size="lg" :alt="track.title" />

      <div class="names">
        <div class="name-text">
          <h3>{{ track.title }}</h3>
          <p v-if="!hasUncertainMembers(track)" class="members">{{ formatPerformanceMembers(track) }}</p>
          <p v-if="track.originalArtist" class="original">原唱 {{ track.originalArtist }}</p>
        </div>
        <button
          type="button" class="ui-btn small ghost key star" :class="{ on: favorite }" :title="favorite ? '取消收藏' : '收藏'"
          :aria-label="favorite ? '取消收藏' : '收藏'" :aria-pressed="favorite" @click="fm('toggleFavorite', track)"
        ><Icon name="star5" :size="18" /></button>
      </div>

      <div class="sources" role="group" aria-label="播放音源">
        <span>音频来源</span>
        <button
          v-for="source in sourceKeys" :key="source.id" type="button" class="ui-btn small source-key"
          :class="{ on: sourceNow === source.id }" :aria-pressed="sourceNow === source.id"
          :disabled="following || !source.target" @click="pickSource(source.target)"
        >{{ source.label }}</button>
      </div>

      <div class="videos">
        <button type="button" class="ui-btn small ghost" @click="addTracks([track], '当前演唱')">
          <Icon name="plus" :size="14" />加入歌单
        </button>
        <button type="button" class="ui-btn small ghost" @click="openFeedback({ topic: 'track', track })">反馈问题</button>
        <button
          v-if="performanceVideoBvid(track) || (hasPerformanceVideo(track) && !selectPrimaryReplayAnchor(track))" type="button" class="ui-btn small ghost"
          @click="openTrackVideo(track)"
        ><Icon name="external" :size="14" />看视频</button>
        <button v-if="selectPrimaryReplayAnchor(track)" type="button" class="ui-btn small ghost" @click="openTrackVideo(track, true)">
          <Icon name="external" :size="14" />看录播
        </button>
      </div>

      <NowTicketStack
        :track="track"
        :versions="versions"
        :following="following"
        @pick="pickVersion"
        @retry="loadVersions"
        @open-session="openRadioDetail('session', $event)"
        @open-work="openRadioDetail('work', $event)"
      />

      <button v-if="nextTrack" type="button" class="next-row" title="播放队列" @click="radioLayers.queue = true">
        <Cover :url="fmCoverUrl(nextTrack)" size="xs" />
        <span class="next-label">下一首</span>
        <span class="next-title">{{ nextTrack.title }}</span>
        <Icon name="forward" :size="14" class="next-arrow" />
      </button>
    </div>

    <div class="lyrics" :class="[`size-${fmSettings.lyricsSize}`, `align-${fmSettings.lyricsAlign}`]">
      <div ref="scroller" class="scroll ui-scroll" tabindex="-1" @wheel.passive="pauseFollow" @keydown="onLyricKey">
        <p v-if="mode === 'loading'" class="state">加载歌词</p>
        <p v-else-if="mode === 'error'" class="state error">
          歌词加载失败<button type="button" class="ui-btn small" @click="fm('retryLyrics')">重试</button>
        </p>
        <p v-else-if="mode === 'none'" class="state">这首歌暂无歌词</p>
        <template v-else-if="mode === 'reference' || mode === 'plain'">
          <button
            v-if="syncSource && !following" type="button" class="ui-btn small sync" @click="fm('choosePlaybackSource', syncSource.target)"
          >使用{{ syncSource.label }}同步歌词</button>
          <div v-if="fmSettings.showStaticLyrics || showStatic" class="static">
            <p v-for="(line, i) in lines" :key="i">{{ line.text }}</p>
          </div>
          <button v-else type="button" class="ui-btn small" @click="showStatic = true">显示文本歌词</button>
        </template>
        <ol v-else class="timed">
          <li
            v-for="(line, i) in lines" :key="i" :data-line="i" class="line" :class="{ on: i === active }"
            :style="{ '--far': active < 0 ? 0 : Math.min(Math.abs(active - i), 4) }"
          >
            <button
              v-if="canSeek(i)" type="button" class="text" :aria-current="i === active ? 'true' : undefined"
              @click="seekLine(i)" @contextmenu.prevent="openVersions(i, $event.currentTarget as HTMLElement)"
            ><ActiveWords v-if="i === active && line.words" /><template v-else>{{ line.text }}</template></button>
            <span v-else class="text">{{ line.text }}</span>
            <button
              v-if="canSeek(i)" type="button" class="more ui-btn small ghost" title="按这句换版本" :aria-label="`按这句换版本：${line.text}`"
              aria-haspopup="menu" :aria-expanded="picked?.index === i" @click="openVersions(i, $event.currentTarget as HTMLElement)"
            ><Icon name="menu" :size="14" /></button>
          </li>
        </ol>
      </div>
      <button v-if="manual && mode === 'synced'" type="button" class="ui-btn small back-line" @click="backToLine">回到当前句</button>
    </div>

    <RadioMenu :open="!!picked" :anchor="picked?.anchor" :items="versionItems" label="按这句换版本" title="按这句换版本" @close="picked = null" />
  </section>
</template>

<style scoped>
.now {
  display: grid; grid-template-columns: 312px minmax(0, 1fr); gap: 20px; padding: 12px 24px 0 14px; box-sizing: border-box;
  background: var(--surface); --paper: 1; color: var(--ink);
}
.head-keys { position: absolute; top: 12px; right: 16px; z-index: 2; display: flex; align-items: center; gap: 4px; }
.key { width: 28px; padding: 0; }
.key.on { color: var(--coral-ink); }
.star.on { color: var(--coral-ink); }
.star.on :deep(path) { fill: currentColor; }
/* Extra padding keeps tilted collectibles and their drop shadows clear of the scroll edge. */
.side { min-height: 0; overflow-y: auto; padding: 8px 10px 24px; display: flex; flex-direction: column; gap: 14px; }
.art { width: 100%; }
.names { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.name-text { min-width: 0; }
.names h3 { margin: 0; font-size: var(--fs-section); font-weight: 800; line-height: 1.3; }
.members { margin: 4px 0 0; font-size: var(--fs-body); color: var(--ink-2); }
.original { margin: 2px 0 0; font-size: var(--fs-label); color: var(--ink-3); }
.sources { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: var(--fs-label); color: var(--ink-3); white-space: nowrap; }
.sources .source-key { padding: 0 6px; }
.source-key.on:not(:disabled) { color: var(--coral-ink); }
.videos { display: flex; flex-wrap: wrap; gap: 6px; margin-top: -6px; }
.next-row {
  width: 100%; box-sizing: border-box;
  display: flex; align-items: center; gap: 8px; padding: 6px 8px;
  border: 0; border-radius: var(--radius-m);
  background: var(--c-100); --paper: 1; color: var(--ink);
  font: inherit; text-align: left; cursor: pointer;
  transition: translate var(--dur-fast) var(--ease-out);
}
.next-row:hover { translate: 0 -1px; }
.next-row :deep(.radio-cover) { width: 28px; height: 28px; }
.next-label { flex: none; font-size: var(--fs-caption); font-weight: 700; color: var(--ink-3); }
.next-title { min-width: 0; flex: 1; font-size: var(--fs-body); font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.next-arrow { flex: none; color: var(--ink-3); }
.lyrics { position: relative; min-height: 0; display: flex; flex-direction: column; --lyric: 18px; }
.lyrics.size-s { --lyric: 15px; }
.lyrics.size-l { --lyric: 22px; }
.lyrics.size-xl { --lyric: 26px; }
.scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 36px 8px 45%; outline: none; }
.state { margin: 40px 0 0; display: flex; align-items: center; gap: 8px; font-size: var(--fs-strong); color: var(--ink-3); }
.state.error { color: var(--bad-ink); }
.sync { margin-bottom: 14px; }
.static p { margin: 0 0 10px; font-size: var(--lyric); line-height: 1.6; color: var(--ink-2); }
.timed { margin: 0; padding: 0; list-style: none; }
.line { display: flex; align-items: center; gap: 4px; }
.line .text {
  padding: 6px 0; border: 0; background: none; font: inherit; font-size: var(--lyric); font-weight: 700; line-height: 1.5;
  color: var(--ink-3); text-align: left; cursor: pointer; transition: color 0.2s ease, opacity 0.2s ease;
  opacity: calc(1 - var(--far, 0) * 0.12);
}
span.text { cursor: default; }
.line.on :deep(.upcoming) { opacity: .55; }
.line.on :deep(.singing) { text-decoration: underline; text-underline-offset: .18em; }
.line.on .text { color: var(--coral-ink); opacity: 1; }
button.text:hover { color: var(--ink); }
.line .more { width: 28px; padding: 0; opacity: 0; }
.line:hover .more, .line .more:focus-visible, .line .more[aria-expanded="true"] { opacity: 1; }
.align-center .line { justify-content: center; }
.align-center .line .text, .align-center .static p { text-align: center; }
.back-line { position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%); }
@media (prefers-reduced-motion: reduce) {
  .next-row { transition: none; }
  .next-row:hover { translate: none; }
}
</style>
