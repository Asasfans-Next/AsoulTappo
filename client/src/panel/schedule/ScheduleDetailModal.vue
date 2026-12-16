<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import {
  DEFAULT_CALENDAR_MEMBERS,
  type CalendarEventItem,
  type CalendarMember,
} from "../../calendar/types";
import { buildReplaySearchUrl, isAllowedLiveUrl, primaryLiveUrl } from "../../calendar/links";
import { liveTitle } from "../../calendar/title";
import { copyText, openLiveLink } from "../../composables/tauri";
import { isEventFollowed, isEventStarred, toggleEventStar } from "../../stores/liveCalendar";
import { settings } from "../../stores/settings";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Icon from "../../ui/Icon.vue";
import Modal from "../../ui/Modal.vue";
import {
  GROUP_DOT_BG,
  eventTimeZoneLabel,
  formatEventSummary,
  formatEventTimeRange,
  formatTicketStatus,
  getTicketState,
  isPreLive,
  memberColorForId,
  memberNameForId,
  resolveMemberStripe,
} from "./scheduleView";

const props = withDefaults(
  defineProps<{
    event: CalendarEventItem;
    members?: Readonly<Record<string, CalendarMember>>;
    nowSec: number;
  }>(),
  {
    members: () => DEFAULT_CALENDAR_MEMBERS,
  },
);

const emit = defineEmits<{
  close: [];
  "manage-follow": [];
}>();

const state = computed(() => getTicketState(props.event, props.nowSec, settings.scheduleZone));
const preLive = computed(() => isPreLive(props.event, props.nowSec, settings.scheduleZone));
const statusText = computed(() => formatTicketStatus(props.event, props.nowSec, settings.scheduleZone));
const timeRange = computed(() => formatEventTimeRange(props.event, settings.scheduleZone));
const zoneLabel = computed(() => eventTimeZoneLabel(props.event, settings.scheduleZone));
const stripeBg = computed(() =>
  resolveMemberStripe(props.event.memberIds, state.value === "ended" || state.value === "cancelled", props.members),
);

const kindLabel = computed(() => (props.event.kind === "live" ? "直播" : "其他"));
const statusTagClass = computed(() => {
  if (state.value === "cancelled") return "cancelled";
  if (state.value === "ended") return "ended";
  if (state.value === "live") return preLive.value ? "pre-live" : "dark";
  return "upcoming";
});

const memberItems = computed(() =>
  props.event.memberIds.map((id) => {
    const info = props.members[id] ?? DEFAULT_CALENDAR_MEMBERS[id];
    return {
      id,
      name: memberNameForId(id, props.members),
      characterId: info?.characterId ?? null,
      roomId: info?.roomId && /^\d+$/.test(info.roomId) ? info.roomId : null,
      color: id === "asoul" ? GROUP_DOT_BG : memberColorForId(id, props.members) ?? "var(--c-400)",
    };
  }),
);

const starred = computed(() => isEventStarred(props.event.id));
const followed = computed(() => isEventFollowed(props.event));
const memberOnlyFollowed = computed(() => followed.value && !starred.value);

const mainLiveUrl = computed(() => primaryLiveUrl(props.event, props.members));
const memberLiveRooms = computed(() => {
  if (mainLiveUrl.value || props.event.kind !== "live") return [];
  const seen = new Set<string>();
  const rooms: { id: string; name: string; url: string }[] = [];
  for (const m of memberItems.value) {
    if (!m.roomId || seen.has(m.roomId)) continue;
    seen.add(m.roomId);
    rooms.push({
      id: m.id,
      name: m.name,
      url: `https://live.bilibili.com/${m.roomId}`,
    });
  }
  return rooms;
});
const originalUrl = computed(() =>
  props.event.links.original && isAllowedLiveUrl(props.event.links.original) ? props.event.links.original : null,
);
const directReplayUrl = computed(() =>
  props.event.links.replay && isAllowedLiveUrl(props.event.links.replay) ? props.event.links.replay : null,
);
const replayUrl = computed(() =>
  state.value === "ended" ? directReplayUrl.value ?? buildReplaySearchUrl(props.event, props.members, props.nowSec) : null,
);

const lockedKey = ref<string | null>(null);
const openedKey = ref<string | null>(null);
const summaryCopied = ref(false);
const linkErrorUrl = ref("");
const errorUrlCopied = ref(false);
let lockTimer: ReturnType<typeof setTimeout> | undefined;
let openTimer: ReturnType<typeof setTimeout> | undefined;
let summaryTimer: ReturnType<typeof setTimeout> | undefined;
let errCopyTimer: ReturnType<typeof setTimeout> | undefined;

async function openExternal(key: string, url: string) {
  if (lockedKey.value === key) return;
  linkErrorUrl.value = "";
  errorUrlCopied.value = false;
  if (!isAllowedLiveUrl(url)) {
    linkErrorUrl.value = url;
    return;
  }
  lockedKey.value = key;
  clearTimeout(lockTimer);
  lockTimer = setTimeout(() => {
    if (lockedKey.value === key) lockedKey.value = null;
  }, 600);

  const ok = await openLiveLink(url);
  if (!ok) {
    linkErrorUrl.value = url;
    return;
  }
  openedKey.value = key;
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    if (openedKey.value === key) openedKey.value = null;
  }, 1300);
}

async function copySummary() {
  try {
    await copyText(formatEventSummary(props.event, settings.scheduleZone, props.members));
    summaryCopied.value = true;
    clearTimeout(summaryTimer);
    summaryTimer = setTimeout(() => {
      summaryCopied.value = false;
    }, 1300);
  } catch {
    /* clipboard failure already logged in tauri.ts */
  }
}

async function copyFailedUrl() {
  if (!linkErrorUrl.value) return;
  try {
    await copyText(linkErrorUrl.value);
    errorUrlCopied.value = true;
    clearTimeout(errCopyTimer);
    errCopyTimer = setTimeout(() => {
      errorUrlCopied.value = false;
    }, 1300);
  } catch {
    /* clipboard failure already logged in tauri.ts */
  }
}

function onFollowClick() {
  if (memberOnlyFollowed.value) {
    emit("manage-follow");
    return;
  }
  toggleEventStar(props.event);
}

onBeforeUnmount(() => {
  clearTimeout(lockTimer);
  clearTimeout(openTimer);
  clearTimeout(summaryTimer);
  clearTimeout(errCopyTimer);
});
</script>

<template>
  <Modal title="日程详情" heading wide @close="$emit('close')">
    <div class="detail">
      <header class="detail-head">
        <i class="head-stripe" :style="{ background: stripeBg }" aria-hidden="true"></i>
        <div class="head-main">
          <div class="tags">
            <span class="ui-tag status-tag" :class="statusTagClass">{{ statusText }}</span>
            <span class="ui-tag kind-tag">{{ event.label || kindLabel }}</span>
            <span v-if="event.label && event.label !== kindLabel" class="ui-tag kind-tag">{{ kindLabel }}</span>
            <span v-if="event.status === 'tentative'" class="ui-tag kind-tag">待定</span>
          </div>
          <h4 class="detail-title" :class="{ cancelled: state === 'cancelled' }">{{ liveTitle(event.title, event.label) }}</h4>
        </div>
      </header>

      <div class="info-well">
        <div class="info-row">
          <span class="info-k"><Icon name="clock" :size="14" />时间</span>
          <span class="info-v latin">{{ timeRange }}<small v-if="zoneLabel" class="tz">{{ zoneLabel }}</small></span>
        </div>
        <div v-if="event.location.trim()" class="info-row">
          <span class="info-k"><Icon name="pin" :size="14" />地点</span>
          <span class="info-v">{{ event.location.trim() }}</span>
        </div>
      </div>

      <div v-if="memberItems.length" class="member-row" aria-label="参演成员">
        <span v-for="m in memberItems" :key="m.id" class="member-badge">
          <CharacterAvatar v-if="m.characterId" :character="m.characterId" :size="22" class="badge-ava" />
          <i v-else class="badge-dot" :style="{ background: m.color }" aria-hidden="true"></i>
          <i class="badge-bar" :style="{ background: m.color }" aria-hidden="true"></i>
          <span>{{ m.name }}</span>
        </span>
      </div>

      <div v-if="event.description.trim()" class="desc-well ui-scroll">
        <p class="desc-text">{{ event.description.trim() }}</p>
      </div>

      <div v-if="linkErrorUrl" class="ui-error err-bar" role="alert">
        <span class="err-msg">无法打开链接：{{ linkErrorUrl }}</span>
        <button type="button" class="ui-btn small" @click="copyFailedUrl">
          <Icon :name="errorUrlCopied ? 'check' : 'copy'" :size="13" />
          {{ errorUrlCopied ? "已复制" : "复制链接" }}
        </button>
      </div>

      <footer class="foot">
        <button type="button" class="ui-btn" @click="copySummary">
          <Icon :name="summaryCopied ? 'check' : 'copy'" :size="14" />
          {{ summaryCopied ? "已复制" : "复制日程摘要" }}
        </button>

        <button
          v-if="state === 'upcoming' || preLive"
          type="button"
          class="ui-btn follow-key"
          :class="{ on: followed }"
          :aria-pressed="followed"
          @click="onFollowClick"
        >
          <Icon name="star5" :size="14" />{{ followed ? "已追播" : "提醒" }}
        </button>

        <template v-if="state !== 'cancelled' && state !== 'ended'">
          <button
            v-if="mainLiveUrl"
            type="button"
            class="ui-btn"
            :class="{ primary: state === 'live' }"
            :disabled="lockedKey === 'live'"
            @click="openExternal('live', mainLiveUrl)"
          >
            <Icon :name="openedKey === 'live' ? 'check' : 'tv'" :size="14" />
            {{ openedKey === "live" ? "已打开" : "去直播间" }}
          </button>
          <button
            v-for="room in memberLiveRooms"
            :key="room.id"
            type="button"
            class="ui-btn"
            :class="{ primary: state === 'live' }"
            :disabled="lockedKey === `room-${room.id}`"
            @click="openExternal(`room-${room.id}`, room.url)"
          >
            <Icon :name="openedKey === `room-${room.id}` ? 'check' : 'tv'" :size="14" />
            {{ openedKey === `room-${room.id}` ? "已打开" : `${room.name}直播间` }}
          </button>
        </template>

        <button
          v-if="originalUrl"
          type="button"
          class="ui-btn"
          :disabled="lockedKey === 'orig'"
          @click="openExternal('orig', originalUrl)"
        >
          <Icon :name="openedKey === 'orig' ? 'check' : 'external'" :size="14" />
          {{ openedKey === "orig" ? "已打开" : "查看原动态" }}
        </button>

        <button
          v-if="replayUrl"
          type="button"
          class="ui-btn"
          :disabled="lockedKey === 'replay'"
          @click="openExternal('replay', replayUrl)"
        >
          <Icon :name="openedKey === 'replay' ? 'check' : directReplayUrl ? 'play' : 'search'" :size="14" />
          {{ openedKey === "replay" ? "已打开" : directReplayUrl ? "看录播" : "搜录播" }}
        </button>
      </footer>
    </div>
  </Modal>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.detail-head {
  display: flex;
  align-items: stretch;
  gap: 12px;
}
.head-stripe {
  flex: none;
  width: 4px;
  border-radius: 999px;
}
.head-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.kind-tag {
  --tag-bg: var(--c-100);
  --paper: 1;
  --tag-fg: var(--ink-2);
}
.status-tag.pre-live {
  --tag-bg: var(--c-500);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  --tag-fg: var(--ink);
}
.status-tag.upcoming {
  --tag-bg: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  --tag-fg: var(--coral-ink);
}
.status-tag.ended {
  --tag-bg: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  --tag-fg: var(--ink-3);
}
.status-tag.cancelled {
  --tag-bg: var(--bad-soft);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  --tag-fg: var(--bad);
}

.detail-title {
  margin: 0;
  font: 800 var(--fs-section)/1.35 var(--font);
  color: var(--ink);
  word-break: break-word;
  user-select: text;
}
.detail-title.cancelled {
  text-decoration: line-through;
  color: var(--ink-3);
}

.info-well {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: var(--radius-m);
  background: var(--c-50);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.info-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
}
.info-k {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 52px;
  font: 700 var(--fs-label)/1.3 var(--font);
  color: var(--ink-3);
}
.info-v {
  flex: 1;
  min-width: 0;
  font: 700 var(--fs-body)/1.4 var(--font);
  color: var(--ink);
  word-break: break-word;
  user-select: text;
}
.info-v.latin {
  font-family: var(--font-latin);
  font-variant-numeric: tabular-nums;
}
.tz {
  margin-left: 8px;
  padding: 1px 6px;
  border-radius: var(--radius-s);
  background: var(--c-100);
  --paper: 1;
  font: 700 var(--fs-caption)/1.2 var(--font);
  color: var(--ink-2);
}

.member-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.member-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px 4px 5px;
  border-radius: var(--radius-key-s);
  background: var(--c-100);
  --paper: 1;
  font: 700 var(--fs-label)/1.2 var(--font);
  color: var(--ink);
}
.badge-ava {
  border-radius: 50%;
}
.badge-dot {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  flex: none;
}
.badge-bar {
  width: 3px;
  height: 11px;
  border-radius: 2px;
  flex: none;
}

.desc-well {
  max-height: 220px;
  overflow-y: auto;
  padding: 12px 14px;
  border-radius: var(--radius-m);
  background: var(--c-50);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.desc-text {
  margin: 0;
  font: 500 var(--fs-body)/1.6 var(--font);
  color: var(--ink);
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
}

.err-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0;
  padding: 8px 10px;
}
.err-msg {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 2px;
}
.follow-key.on :deep(path) {
  fill: var(--c-600);
  stroke: var(--c-700);
}
.follow-key.on {
  color: var(--coral-ink);
}
:root[data-theme="circus"] .status-tag.pre-live {
  --tag-bg: var(--velvet);
  --tag-fg: var(--surface);
}
:root[data-theme="circus"] .follow-key.on :deep(path) {
  fill: var(--c-700);
  stroke: var(--c-800);
}
</style>
