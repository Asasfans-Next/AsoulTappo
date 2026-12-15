<script setup lang="ts">
// Now playing (design section 7.1), over the radio page's content with the player bar left showing: the track, its
// sources, videos, facts, other versions and what comes next on the left; its lyrics on the right, the line being sung
// kept a little above the middle. A click on a line plays from it; its ⋯ (or a right click) finds the other versions
// that sing it.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { formatPerformanceMembers, isPerformanceAudioPlayable, type PerformanceDTO, type SourceKind, type VerificationState } from "../../fm/asfm";
import { fmCoverUrl } from "../../fm/api";
import { isFavorite } from "../../fm/favorites-store";
import { lyrics } from "../../fm/lyrics-state";
import { currentTrack, hasPerformanceVideo, SOURCE_LABELS } from "../../fm/playback";
import {
  getPlaybackSourceTargets, performanceVideoBvid, playbackSource, playerState, resolveCurrentAudioTarget, selectPrimaryReplayAnchor,
} from "../../fm/player-store";
import { settings as fmSettings } from "../../fm/settings-store";
import { findLyricVersions, workPerformances, type LyricVersion } from "../../fm/versions";
import { openRadioDetail, radioLayers } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { together } from "../../radio/together";
import { sessionLabel, VERSION_TYPE_LABELS } from "../../radio/trackText";
import { openTrackVideo } from "../../radio/video";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import SegTabs from "../../ui/SegTabs.vue";
import Cover from "./Cover.vue";
import RadioMenu, { type RadioMenuItem } from "./RadioMenu.vue";

const CATALOG_LABELS: Record<SourceKind, string> = {
  asoul_csv: "曲库档案", vtb_studio: "VTB-STUDIO", netease_radio: "网易云电台",
  netease_studio: "网易云精修", bili_official: "B 站官方", bili_studio: "B 站工作室", bili_clip: "B 站切片",
};
const VERIFICATION_LABELS: Record<VerificationState, string> = { verified: "已核验", probable: "待核验", conflict: "资料有冲突" };

const track = computed(() => currentTrack.value);
const following = computed(() => together.joined);

onMounted(() => void fm("panelLyrics", true));
onBeforeUnmount(() => void fm("panelLyrics", false));

// ---- sources
const targets = computed(() => (track.value ? getPlaybackSourceTargets(track.value) : []));
const sourceTabs = computed(() => targets.value.map((target) => {
  const source = playbackSource(target);
  return { id: source as string, label: source === "replay" ? "录播" : source === "netease_studio" ? "网易云精修" : SOURCE_LABELS[source] };
}));
const sourceNow = computed(() => {
  const t = track.value;
  const target = t ? resolveCurrentAudioTarget(t) : null;
  return target ? (playbackSource(target) as string) : "";
});
function pickSource(id: string) {
  const target = targets.value.find((candidate) => playbackSource(candidate) === id);
  if (target) void fm("choosePlaybackSource", target);
}

// ---- other versions and what comes next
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
const otherVersions = computed(() => versions.value.items
  .filter((version) => version.id !== track.value?.id && isPerformanceAudioPlayable(version)).slice(0, 3));
const upcoming = computed(() => playerState.queue.slice(playerState.currentIndex + 1, playerState.currentIndex + 4));

// ---- lyrics
const mode = computed(() => lyrics.mode.value);
const lines = computed(() => lyrics.parsed.value.lines);
const active = computed(() => lyrics.activeLineIndex.value);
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
    label: `${formatPerformanceMembers(match.track)} · ${match.track.date} · ${VERSION_TYPE_LABELS[match.track.versionType]}`,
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
      <button type="button" class="ui-btn small ghost key" title="播放队列" aria-label="播放队列" @click="radioLayers.queue = true">
        <Icon name="queue" :size="16" />
      </button>
      <button type="button" class="ui-btn small ghost key" title="播放器设置" aria-label="播放器设置" @click="radioLayers.settings = true">
        <Icon name="gear" :size="16" />
      </button>
      <button type="button" class="ui-btn small ghost key" title="关闭" aria-label="关闭" @click="radioLayers.nowPlaying = false">
        <Icon name="down" :size="16" />
      </button>
    </div>

    <div class="side ui-scroll">
      <Cover class="art" :url="fmCoverUrl(track)" size="lg" />
      <div class="names">
        <div>
          <h3>{{ track.title }}</h3>
          <p class="members">{{ formatPerformanceMembers(track) }}</p>
          <p v-if="track.originalArtist" class="original">
            原唱 {{ track.originalArtist }}{{ track.artistConfidence === "unverified" ? "（待核验）" : "" }}
          </p>
        </div>
        <button
          type="button" class="ui-btn small ghost key star" :class="{ on: favorite }" :title="favorite ? '取消收藏' : '收藏'"
          :aria-label="favorite ? '取消收藏' : '收藏'" :aria-pressed="favorite" @click="fm('toggleFavorite', track)"
        ><Icon name="star5" :size="18" /></button>
      </div>

      <section v-if="sourceTabs.length" class="block">
        <h4>音源</h4>
        <SegTabs :tabs="sourceTabs" :model-value="sourceNow" label="播放音源" :disabled="following" @update:model-value="pickSource" />
      </section>

      <div v-if="performanceVideoBvid(track) || hasPerformanceVideo(track)" class="videos">
        <button
          v-if="performanceVideoBvid(track) || !selectPrimaryReplayAnchor(track)" type="button" class="ui-btn small"
          @click="openTrackVideo(track)"
        ><Icon name="external" :size="14" />看视频</button>
        <button v-if="selectPrimaryReplayAnchor(track)" type="button" class="ui-btn small" @click="openTrackVideo(track, true)">
          <Icon name="external" :size="14" />看录播
        </button>
      </div>

      <section class="block">
        <h4>演唱信息</h4>
        <dl class="credits">
          <dt>版本</dt><dd>{{ VERSION_TYPE_LABELS[track.versionType] }}</dd>
          <dt>日期</dt><dd>{{ track.date }}</dd>
          <template v-if="track.sessionId">
            <dt>场次</dt>
            <dd><button type="button" class="link" @click="openRadioDetail('session', track.sessionId)">
              {{ track.replayTitle ? sessionLabel(track.replayTitle) : "查看场次" }}
            </button></dd>
          </template>
          <dt>核验</dt><dd>{{ VERIFICATION_LABELS[track.verificationState ?? "probable"] }}</dd>
          <template v-if="track.sources.length">
            <dt>来源</dt><dd>{{ track.sources.map((s) => CATALOG_LABELS[s]).join("、") }}</dd>
          </template>
        </dl>
      </section>

      <section v-if="versions.state !== 'ready' || versions.items.length > 1" class="block">
        <div class="sub-head">
          <h4>其他版本</h4>
          <button v-if="versions.items.length > 1" type="button" class="link" @click="openRadioDetail('work', track.workId)">全部版本</button>
        </div>
        <p v-if="versions.state === 'error'" class="error">
          其他版本加载失败<button type="button" class="ui-btn small" @click="loadVersions">重试</button>
        </p>
        <ul class="mini">
          <li v-for="version in otherVersions" :key="version.id">
            <button type="button" :disabled="following" @click="fm('playPerformance', version, { from: playerState.playFrom })">
              <Cover :url="fmCoverUrl(version)" size="xs" />
              <span><b>{{ formatPerformanceMembers(version) }}</b><small>{{ version.date }} · {{ VERSION_TYPE_LABELS[version.versionType] }}</small></span>
              <Icon name="play" :size="14" />
            </button>
          </li>
        </ul>
      </section>

      <section v-if="upcoming.length && !following" class="block">
        <h4>接下来</h4>
        <ul class="mini">
          <li v-for="(next, i) in upcoming" :key="next.id">
            <button type="button" @click="fm('playIndex', playerState.currentIndex + 1 + i)">
              <Cover :url="fmCoverUrl(next)" size="xs" />
              <span><b>{{ next.title }}</b><small>{{ formatPerformanceMembers(next) }}</small></span>
              <Icon name="play" :size="14" />
            </button>
          </li>
        </ul>
      </section>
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
            >{{ line.text }}</button>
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
  display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 24px; padding: 20px 24px 0; box-sizing: border-box;
  background: var(--surface); --paper: 1; color: var(--ink);
}
.head-keys { position: absolute; top: 12px; right: 16px; z-index: 2; display: flex; gap: 4px; }
.key { width: 28px; padding: 0; }
.star.on { color: var(--coral-ink); }
.star.on :deep(path) { fill: currentColor; }
.side { min-height: 0; overflow-y: auto; padding-bottom: 20px; display: flex; flex-direction: column; gap: 14px; }
.art { width: 300px; height: 168px; border-radius: var(--radius-m); }
.names { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.names h3 { margin: 0; font-size: 18px; font-weight: 800; line-height: 1.3; }
.members { margin: 4px 0 0; font-size: 13px; color: var(--ink-2); }
.original { margin: 2px 0 0; font-size: 12px; color: var(--ink-3); }
.block { display: flex; flex-direction: column; gap: 8px; }
.block h4 { margin: 0; font-size: 12px; font-weight: 800; color: var(--ink-3); letter-spacing: 0.04em; }
.sub-head { display: flex; align-items: center; justify-content: space-between; }
.videos { display: flex; gap: 8px; }
.credits { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; font-size: 13px; }
.credits dt { color: var(--ink-3); }
.credits dd { margin: 0; min-width: 0; color: var(--ink); overflow-wrap: anywhere; }
.link { padding: 0; border: 0; background: none; font: inherit; font-size: 12px; color: var(--coral-ink); cursor: pointer; text-align: left; }
.credits .link { font-size: 13px; }
.error { margin: 0; display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--bad-ink); }
.mini { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.mini button {
  width: 100%; display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 4px 6px;
  border: 0; border-radius: var(--radius-s); background: transparent; color: var(--ink); font: inherit; text-align: left; cursor: pointer;
}
.mini button:hover:not(:disabled) { background: var(--c-50); }
.mini button:disabled { cursor: default; opacity: 0.6; }
.mini .radio-cover { width: 32px; height: 32px; }
.mini span { min-width: 0; display: flex; flex-direction: column; }
.mini b, .mini small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mini b { font-size: 13px; }
.mini small { font-size: 11px; color: var(--ink-3); }
.lyrics { position: relative; min-height: 0; display: flex; flex-direction: column; --lyric: 18px; }
.lyrics.size-s { --lyric: 15px; }
.lyrics.size-l { --lyric: 22px; }
.lyrics.size-xl { --lyric: 26px; }
.scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 36px 8px 45%; outline: none; }
.state { margin: 40px 0 0; display: flex; align-items: center; gap: 8px; font-size: 14px; color: var(--ink-3); }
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
.line.on .text { color: var(--coral-ink); opacity: 1; }
button.text:hover { color: var(--ink); }
.line .more { width: 28px; padding: 0; opacity: 0; }
.line:hover .more, .line .more:focus-visible, .line .more[aria-expanded="true"] { opacity: 1; }
.align-center .line { justify-content: center; }
.align-center .line .text, .align-center .static p { text-align: center; }
.back-line { position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%); }
</style>
