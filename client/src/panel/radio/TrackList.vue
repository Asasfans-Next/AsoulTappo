<script setup lang="ts">
// The rows of tracks every list of the radio shows (design section 3): a click plays the list from that row, the
// row being played has a coral title and bars over its cover, a star and a ⋯ menu on the right. Rows of tracks that
// cannot be played are grey; rows of removed tracks say why.
import { computed, ref } from "vue";
import { formatDurationMs, formatPerformanceMembers, isPerformanceAudioPlayable, PERFORMANCE_REMOVAL_REASON_LABELS,
  type PerformanceDTO } from "../../fm/asfm";
import { fmCoverUrl } from "../../fm/api";
import { isFavorite } from "../../fm/favorites-store";
import { hasPerformanceVideo } from "../../fm/playback";
import { getCurrentTrack, playerState, selectPrimaryReplayAnchor, type PlayOptions } from "../../fm/player-store";
import { openRadioDetail } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { together } from "../../radio/together";
import { openTrackVideo } from "../../radio/video";
import { formatClock, isLiveTrack, sessionLabel, trackWebUrl, VERSION_TAGS, type TrackListItem } from "../../radio/trackText";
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
const tagOf = (item: TrackListItem) => (isLiveTrack(item) ? VERSION_TAGS[item.versionType] : undefined);
const startOf = (item: TrackListItem) => (isLiveTrack(item) ? selectPrimaryReplayAnchor(item)?.targetStartMs : undefined);

function secondLine(item: TrackListItem): string {
  if (!isLiveTrack(item)) return `已删除 · ${removedReason(item)}`;
  if (props.primary === "members") return item.title;
  const parts = [];
  if (item.originalArtist) parts.push(`原唱 ${item.originalArtist}`);
  if (item.replayTitle) parts.push(sessionLabel(item.replayTitle));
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
  out.push({ label: "复制链接", icon: "copy", run: () => void copyLink(item) });
  out.push(...(props.extraMenu?.(item) ?? []));
  return out;
});

function onKey(e: KeyboardEvent, item: TrackListItem) {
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
  <div class="track-list" :class="{ compact, index: lead === 'index' }" role="list" :aria-label="label">
    <div
      v-for="(item, i) in items" :key="item.id" role="listitem" tabindex="0" class="track"
      :class="{ active: item.id === activeId, off: !playable(item) }"
      @click="play(item)" @keydown="onKey($event, item)"
    >
      <span class="lead">
        <Cover v-if="lead === 'cover'" :url="isLiveTrack(item) ? fmCoverUrl(item) : null" size="sm" />
        <span v-else class="num">{{ isLiveTrack(item) && numberOf ? numberOf(item, i) : i + 1 }}</span>
        <span v-if="item.id === activeId" class="bars"><PlayingBars :playing="item.id === playingId" /></span>
      </span>
      <span class="main">
        <span class="title-line">
          <b class="title">{{ primary === "members" ? formatPerformanceMembers(item as PerformanceDTO) || item.title : item.title }}</b>
          <span v-if="isLiveTrack(item) && item.isOriginal" class="ui-tag">原创</span>
          <span v-if="tagOf(item)" class="ui-tag">{{ tagOf(item) }}</span>
        </span>
        <span v-if="!compact && secondLine(item)" class="sub" :class="{ removed: !isLiveTrack(item) }">{{ secondLine(item) }}</span>
      </span>
      <span v-if="!compact" class="meta">
        <template v-if="primary === 'title'">{{ item.members.join("、") }}</template>
        <template v-if="showDate"><template v-if="primary === 'title' && item.members.length"> · </template>{{ item.date }}</template>
      </span>
      <span v-if="replayStart && !compact" class="start num">{{ startOf(item) == null ? "—" : formatClock(startOf(item)! / 1000) }}</span>
      <span v-if="!compact" class="duration num">{{ isLiveTrack(item) ? formatDurationMs(item.durationMs) : "" }}</span>
      <span class="actions" @click.stop>
        <button
          v-if="isLiveTrack(item)" type="button" class="act" :class="{ on: isFavorite(item.id) }"
          :title="isFavorite(item.id) ? '取消收藏' : '收藏'" :aria-label="isFavorite(item.id) ? '取消收藏' : '收藏'"
          :aria-pressed="isFavorite(item.id)" @click="toggleFavorite(item)"
        ><Icon name="star5" :size="16" /></button>
        <button
          v-if="isLiveTrack(item) || removedMenu" type="button" class="act" title="更多" aria-label="更多" aria-haspopup="menu"
          :aria-expanded="menu?.item.id === item.id" @click="openMenu(item, $event)"
        ><Icon name="menu" :size="16" /></button>
      </span>
    </div>
    <RadioMenu :open="!!menu" :anchor="menu?.anchor" :items="menuItems" label="曲目操作" @close="menu = null" />
  </div>
</template>

<style scoped>
/* The list lies in a well one step darker than the sheet; the row under the pointer lifts to white. */
.track-list {
  display: flex; flex-direction: column; gap: 2px; padding: 6px; border-radius: var(--radius-l);
  background: var(--c-100); --paper: 1; color: var(--ground-ink, currentColor);
}
.track-list.compact { display: grid; grid-template-columns: 1fr 1fr; column-gap: 16px; }
.track {
  display: grid; grid-template-columns: 36px minmax(0, 1fr) minmax(0, auto) auto auto auto; align-items: center; gap: 12px;
  min-height: 52px; padding: 6px 8px; border-radius: var(--radius-m); cursor: pointer; color: var(--ink);
  transition: background-color 0.15s ease;
}
.compact .track { grid-template-columns: 36px minmax(0, 1fr) auto; min-height: 48px; }
.index .track { grid-template-columns: 28px minmax(0, 1fr) minmax(0, auto) auto auto auto; }
.track:hover, .track:focus-visible { background: var(--surface); outline: none; }
.track.off { cursor: default; color: var(--ink-3); }
.track.off .lead { opacity: 0.5; }
.lead { position: relative; width: 36px; height: 36px; display: grid; place-items: center; }
.index .lead { width: 28px; }
.lead .radio-cover { width: 36px; height: 36px; }
.num { font: 700 14px/1 var(--font-latin); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.bars {
  position: absolute; inset: 0; display: grid; place-items: center; border-radius: var(--radius-s);
  background: rgba(var(--c-900-rgb), 0.42); color: #fff;
}
.index .bars { background: var(--surface); color: var(--coral-ink); }
.main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.title-line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 700; }
.active .title { color: var(--coral-ink); }
.title-line .ui-tag { flex: none; }
.sub { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--ink-3); }
.sub.removed { color: var(--bad-ink); }
.meta { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--ink-2); }
.start, .duration { font: 700 13px/1 var(--font-latin); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.duration { min-width: 40px; text-align: right; }
.actions { display: flex; gap: 2px; }
.act {
  width: 28px; height: 28px; padding: 0; border: 0; border-radius: 50%; display: grid; place-items: center;
  background: transparent; color: var(--ink-3); cursor: pointer; opacity: 0;
  transition: opacity 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}
.track:hover .act, .track:focus-within .act, .act.on, .act[aria-expanded="true"] { opacity: 1; }
.act:hover { background: var(--c-100); color: var(--coral-ink); }
.act.on { color: var(--c-500); }
.act.on :deep(path) { fill: currentColor; }
</style>
