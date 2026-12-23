<script setup lang="ts">
import { addTracks } from "../../radio/personal";
// Shared radio tracks with a cover or number, one title tag and trailing actions. Full rows show a subtitle and
// aligned times; compact rows keep just the title and actions. Bars mark the current track in either layout.
import { computed, ref } from "vue";
import { formatDurationMs, formatPerformanceMembers, hasUncertainMembers, isPerformanceAudioPlayable, PERFORMANCE_REMOVAL_REASON_LABELS,
  type PerformanceDTO, type SongsQueryParams } from "../../fm/asfm";
import { fmCoverUrl } from "../../fm/api";
import { isFavorite } from "../../fm/favorites-store";
import { hasPerformanceVideo } from "../../fm/playback";
import { getCurrentTrack, playerState, selectPrimaryReplayAnchor, type PlayOptions } from "../../fm/player-store";
import { openFeedback } from "../../radio/feedback";
import { openRadioDetail } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { together } from "../../radio/together";
import { openTrackVideo } from "../../radio/video";
import { formatClock, isLiveTrack, isRelease, sessionLabel, trackWebUrl, VERSION_TAGS, type TrackListItem } from "../../radio/trackText";
import Icon from "../../ui/Icon.vue";
import Cover from "./Cover.vue";
import PlayingBars from "./PlayingBars.vue";
import RadioMenu, { type RadioMenuItem } from "./RadioMenu.vue";

const props = withDefaults(defineProps<{
  items: readonly TrackListItem[];
  label: string;
  /** cover: the track's frame; index: its number in the list (`numberOf`, or the row's). */
  lead?: "cover" | "index";
  /** What a click plays: these, from the clicked track; by default the playable tracks of the list. */
  queueItems?: readonly PerformanceDTO[];
  playOptions?: PlayOptions;
  catalog?: SongsQueryParams;
  /** Two columns of short rows (the home page): no date, duration or second line. */
  compact?: boolean;
  /** members: the singers are the row's main text (a work's versions). */
  primary?: "title" | "members";
  showDate?: boolean;
  /** The time in the session's recording where the song starts (a session's tracks). */
  replayStart?: boolean;
  numberOf?: (perf: PerformanceDTO, index: number) => number | string;
  hideWorkLink?: boolean;
  hideSessionLink?: boolean;
  /** The page's own menu items, after the common ones (the recent plays' removal). */
  extraMenu?: (perf: PerformanceDTO) => RadioMenuItem[];
  /** The only menu items of a removed track (the favourites' removal). */
  removedMenu?: (item: TrackListItem) => RadioMenuItem[];
}>(), { lead: "cover", primary: "title", showDate: true });
const emit = defineEmits<{ play: [] }>();

const queue = computed(() => props.queueItems ?? props.items.filter((item): item is PerformanceDTO =>
  isLiveTrack(item) && isPerformanceAudioPlayable(item)));
const activeId = computed(() => getCurrentTrack()?.id);
const playingId = computed(() => (playerState.isPlaying ? activeId.value : undefined));

const playable = (item: TrackListItem) => isLiveTrack(item) && isPerformanceAudioPlayable(item);
const removedReason = (item: TrackListItem) => (isLiveTrack(item) ? "" : item.reason || PERFORMANCE_REMOVAL_REASON_LABELS[item.reasonCode]);
function tagOf(item: TrackListItem) {
  if (!isLiveTrack(item)) return;
  return item.isOriginal ? "原创" : VERSION_TAGS[item.versionType];
}
const startOf = (item: TrackListItem) => (isLiveTrack(item) ? selectPrimaryReplayAnchor(item)?.targetStartMs : undefined);

function secondLine(item: TrackListItem): string {
  if (!isLiveTrack(item)) return `已删除 · ${removedReason(item)}`;
  if (props.primary === "members") return hasUncertainMembers(item) ? "" : item.title;
  const parts = [];
  if (item.originalArtist) parts.push(`原唱 ${item.originalArtist}`);
  if (item.replayTitle) parts.push(sessionLabel(item.replayTitle));
  if (!props.showDate && isRelease(item)) parts.push(`发行于 ${item.date}`);
  return parts.join(" / ");
}

function play(item: TrackListItem) {
  if (!isLiveTrack(item) || !playable(item)) return;
  emit("play");
  if (activeId.value === item.id) {
    void fm("togglePlay");
    return;
  }
  // Listening together, a click asks the room for the song.
  if (together.joined) {
    void fm("listenRequest", item);
    return;
  }
  if (props.catalog) {
    void fm("playCatalog", props.catalog, undefined, item.id);
    return;
  }
  const list = queue.value;
  const at = list.findIndex((track) => track.id === item.id);
  if (at >= 0) void fm("playQueue", [...list], at, props.playOptions ?? {});
  else void fm("playPerformance", item, props.playOptions ?? {});
}

async function toggleFavorite(item: PerformanceDTO) {
  await fm("toggleFavorite", item);
}

const menu = ref<{ item: TrackListItem; anchor: HTMLElement } | null>(null);
function openMenu(item: TrackListItem, e: MouseEvent) {
  const anchor = e.currentTarget as HTMLElement;
  menu.value = menu.value?.item.id === item.id ? null : { item, anchor };
}
async function copyLink(item: PerformanceDTO) {
  try {
    await navigator.clipboard.writeText(trackWebUrl(item));
    void fm("notify", "链接已复制");
  } catch {
    void fm("notify", "复制链接失败，请重试");
  }
}
const menuItems = computed<RadioMenuItem[]>(() => {
  const item = menu.value?.item;
  if (!item) return [];
  if (!isLiveTrack(item)) return props.removedMenu?.(item) ?? [];
  const out: RadioMenuItem[] = [];
  if (playable(item) && together.joined) out.push({ label: "点歌", icon: "plus", run: () => void fm("listenRequest", item) });
  else if (playable(item)) {
    out.push({ label: "下一首播放", icon: "skip", run: () => void fm("playNext", item) });
    out.push({ label: "加入队列", icon: "queue", run: () => void fm("addToQueue", item) });
  }
  if (item.workId && !props.hideWorkLink) out.push({ label: "去作品页", icon: "music", run: () => openRadioDetail("work", item.workId) });
  if (item.sessionId && !props.hideSessionLink) {
    const id = item.sessionId;
    out.push({ label: "去场次页", icon: "calendar", run: () => openRadioDetail("session", id) });
  }
  if (hasPerformanceVideo(item) || (props.playOptions?.from === "replay" && selectPrimaryReplayAnchor(item))) {
    out.push({ label: "看视频", icon: "external", run: () => openTrackVideo(item, props.playOptions?.from === "replay") });
  }
  const faved = isFavorite(item.id);
  out.push({ label: faved ? "取消收藏" : "收藏", icon: "star5", run: () => void toggleFavorite(item) });
  out.push({ label: "加入歌单", icon: "plus", run: () => addTracks([item]) });
  out.push({ label: "反馈问题", icon: "info", run: () => openFeedback({ topic: "track", track: item }) });
  out.push({ label: "复制链接", icon: "copy", run: () => void copyLink(item) });
  out.push(...(props.extraMenu?.(item) ?? []));
  return out;
});

function onKey(e: KeyboardEvent, item: TrackListItem) {
  // A key on the row's own buttons (favorite, more) is theirs.
  if (e.target !== e.currentTarget) return;
  if (e.key === "Enter") {
    e.preventDefault();
    play(item);
    return;
  }
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  e.preventDefault();
  const row = (e.currentTarget as HTMLElement);
  const next = (e.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling) as HTMLElement | null;
  next?.focus();
}
</script>

<template>
  <div class="track-list" :class="{ compact, index: lead === 'index', replay: replayStart }" role="list" :aria-label="label">
    <div
      v-for="(item, i) in items" :key="item.id" role="listitem" tabindex="0" class="track"
      :class="{ active: item.id === activeId, off: !playable(item) }"
      @click="play(item)" @keydown="onKey($event, item)"
    >
      <span class="lead">
        <Cover v-if="lead === 'cover'" :url="isLiveTrack(item) ? fmCoverUrl(item) : null" size="sm" />
        <span v-else-if="item.id !== activeId" class="num">{{ isLiveTrack(item) && numberOf ? numberOf(item, i) : i + 1 }}</span>
        <span v-if="item.id === activeId" class="play-state"><PlayingBars :playing="item.id === playingId" /></span>
      </span>
      <span class="main">
        <span class="title-line">
          <b v-if="primary === 'members' && isLiveTrack(item) && !hasUncertainMembers(item)" class="title">{{ formatPerformanceMembers(item) }}</b>
          <b v-else class="title">{{ item.title }}</b>
          <span v-if="tagOf(item)" class="tag">{{ tagOf(item) }}</span>
        </span>
        <span v-if="!compact && secondLine(item)" class="sub" :class="{ removed: !isLiveTrack(item) }">{{ secondLine(item) }}</span>
      </span>
      <span v-if="!compact" class="meta">
        <span v-if="primary === 'title'" class="members">{{ item.members.join("、") }}</span>
        <span v-if="showDate" class="date num">{{ item.date }}</span>
      </span>
      <span v-if="replayStart && !compact" class="start num">{{ startOf(item) == null ? "—" : formatClock(startOf(item)! / 1000) }}</span>
      <span v-if="!compact" class="duration num">{{ isLiveTrack(item) ? formatDurationMs(item.durationMs) : "" }}</span>
      <span class="actions" @click.stop>
        <button
          v-if="isLiveTrack(item)" type="button" class="ui-btn ghost small act" :class="{ on: isFavorite(item.id) }"
          :title="isFavorite(item.id) ? '取消收藏' : '收藏'" :aria-label="isFavorite(item.id) ? '取消收藏' : '收藏'"
          :aria-pressed="isFavorite(item.id)" @click="toggleFavorite(item)"
        ><Icon name="star5" :size="16" /></button>
        <button
          v-if="isLiveTrack(item) || removedMenu" type="button" class="ui-btn ghost small act" title="更多" aria-label="更多" aria-haspopup="menu"
          :aria-expanded="menu?.item.id === item.id" @click="openMenu(item, $event)"
        ><Icon name="menu" :size="16" /></button>
      </span>
    </div>
    <RadioMenu :open="!!menu" :anchor="menu?.anchor" :items="menuItems" label="曲目操作" @close="menu = null" />
  </div>
</template>

<style scoped>
.track-list {
  --lead-width: 36px;
  display: flex; flex-direction: column; gap: 2px; padding: 6px; border-radius: var(--radius-l);
  background: var(--c-100); --paper: 1; color: var(--ink);
}
.track-list.index { --lead-width: 28px; }
.track-list.compact { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 16px; }
.track {
  display: grid; grid-template-columns: var(--lead-width) minmax(0, 1fr) auto 40px 58px; align-items: center; gap: 12px;
  box-sizing: border-box; min-height: 52px; padding: 6px 8px; border-radius: var(--radius-m); cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-out);
}
.replay .track { grid-template-columns: var(--lead-width) minmax(0, 1fr) auto 56px 40px 58px; }
.compact .track { grid-template-columns: var(--lead-width) minmax(0, 1fr) 58px; min-height: 48px; }
.track:hover, .track:focus-visible { background: var(--surface); outline: none; }
.track.off { cursor: default; color: var(--ink-3); }
.track.off .lead { opacity: 0.5; }
.lead { position: relative; height: 36px; display: grid; align-items: center; }
.lead .radio-cover { width: 36px; height: 36px; }
.num {
  font: 700 var(--fs-body)/1 var(--font-latin); font-variant-numeric: tabular-nums;
  text-align: right; white-space: nowrap; color: var(--ink-3);
}
.lead .num { font-size: var(--fs-strong); }
.play-state {
  position: absolute; inset: 0; display: grid; place-items: center; border-radius: var(--radius-s);
  background: color-mix(in srgb, var(--ink) 72%, transparent); color: var(--surface);
}
.index .play-state { background: none; color: var(--coral-ink); justify-items: end; }
.main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.title-line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.title, .sub, .members { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.title { font-size: var(--fs-strong); font-weight: 700; line-height: 18px; }
.active .title { color: var(--coral-ink); }
.tag { flex: none; font: 800 var(--fs-caption)/1 var(--font); color: var(--coral-ink); }
.sub { font-size: var(--fs-label); line-height: 16px; color: var(--ink-3); }
.sub.removed { color: var(--coral-ink); }
.meta { display: flex; align-items: center; gap: 12px; max-width: 220px; font-size: var(--fs-label); color: var(--ink-2); }
.date { flex: none; min-width: 64px; }
.actions { display: flex; justify-content: flex-end; gap: 2px; }
.actions .act {
  width: 28px; padding: 0; opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
}
.track:hover .act, .track:focus-within .act, .act.on, .act[aria-expanded="true"] { opacity: 1; }
.actions .act.on:not(:disabled) { color: var(--coral-ink); }
.act.on :deep(path) { fill: currentColor; }
@media (prefers-reduced-motion: reduce) {
  .act { transform: none; }
}
</style>
