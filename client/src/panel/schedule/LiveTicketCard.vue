<script setup lang="ts">
// A broadcast of the schedule as a ticket: when, who, what, and the keys for it. Where the save has the live ticket of it
// (票夹) the ticket it kept shows by the keys; where it missed it of late, the key to make up for it (补票) is there.
import { computed, onBeforeUnmount, ref } from "vue";
import type { LiveTicket, TicketMakeupOffer } from "../../net/api";
import {
  DEFAULT_CALENDAR_MEMBERS,
  type CalendarEventItem,
  type CalendarMember,
} from "../../calendar/types";
import { buildReplaySearchUrl, isAllowedLiveUrl, primaryLiveUrl } from "../../calendar/links";
import { liveTitle } from "../../calendar/title";
import { openLiveLink } from "../../composables/tauri";
import { isEventFollowed, isEventStarred, toggleEventStar } from "../../stores/liveCalendar";
import { settings } from "../../stores/settings";
import { reducedMotion } from "../../stores/theme";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Icon from "../../ui/Icon.vue";
import {
  FIVE_MEMBER_DOT_BG,
  WEEKDAY_NAMES,
  eventDateKeys,
  formatScheduleTime,
  formatShortDate,
  formatStubEndTime,
  formatTicketStatus,
  getTicketState,
  isPreLive,
  memberColorForId,
  memberNameForId,
  resolveMemberStripe,
  shownMemberIds,
  weekdayOfDateKey,
} from "./scheduleView";

const props = withDefaults(
  defineProps<{
    event: CalendarEventItem;
    members?: Readonly<Record<string, CalendarMember>>;
    nowSec: number;
    pageActive?: boolean;
    showDate?: boolean;
    /** The save's live ticket of the broadcast, and its number in the folder. */
    stub?: LiveTicket;
    stubNo?: number;
    /** The broadcast missed of late, to make up for. */
    offer?: TicketMakeupOffer;
    /** A ticket is being made up for or the folder read: the key waits. */
    buying?: boolean;
  }>(),
  {
    members: () => DEFAULT_CALENDAR_MEMBERS,
    pageActive: true,
    showDate: false,
  },
);

const emit = defineEmits<{
  select: [event: CalendarEventItem];
  "link-error": [url: string];
  "manage-follow": [];
  makeup: [offer: TicketMakeupOffer];
}>();
/** How long it stayed, as the stub has it: 1:05 for an hour and five minutes, 42' under an hour. */
function stay(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")}` : `${m}'`;
}

const state = computed(() => getTicketState(props.event, props.nowSec, settings.scheduleZone));
const preLive = computed(() => isPreLive(props.event, props.nowSec, settings.scheduleZone));
const statusText = computed(() => formatTicketStatus(props.event, props.nowSec, settings.scheduleZone));
/** The kept ticket is in its members' colours even after the broadcast. */
const stripeBgKept = computed(() => resolveMemberStripe(props.event.memberIds, false, props.members));
const stripeBg = computed(() =>
  resolveMemberStripe(props.event.memberIds, state.value === "ended" || state.value === "cancelled", props.members),
);

const dateKeys = computed(() => eventDateKeys(props.event, settings.scheduleZone));
const dateHeader = computed(() => {
  const first = dateKeys.value[0];
  if (!first) return "";
  return `${formatShortDate(first)} ${WEEKDAY_NAMES[weekdayOfDateKey(first)]}`;
});
const startClock = computed(() =>
  props.event.startAt != null ? formatScheduleTime(props.event.startAt, settings.scheduleZone) : "--:--",
);
const endClock = computed(() => formatStubEndTime(props.event, settings.scheduleZone));
const allDayDateText = computed(() => {
  if (!dateKeys.value.length) return "";
  const first = dateKeys.value[0]!;
  const last = dateKeys.value[dateKeys.value.length - 1]!;
  const short = (k: string) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`;
  return first === last ? short(first) : `${short(first)}–${short(last)}`;
});

const memberBadges = computed(() =>
  shownMemberIds(props.event.memberIds).map((id) => {
    const info = props.members[id] ?? DEFAULT_CALENDAR_MEMBERS[id];
    return {
      id,
      name: memberNameForId(id, props.members),
      characterId: info?.characterId ?? null,
      color: id === "asoul" ? FIVE_MEMBER_DOT_BG : memberColorForId(id, props.members) ?? "var(--c-400)",
    };
  }),
);
const memberNamesText = computed(() => memberBadges.value.map((m) => m.name).join(" · "));

const starred = computed(() => isEventStarred(props.event.id));
const followed = computed(() => isEventFollowed(props.event));
const memberOnlyFollowed = computed(() => followed.value && !starred.value);
const followTitle = computed(() => {
  if (starred.value) return "取消本场提醒";
  if (memberOnlyFollowed.value) return "已关注参演成员，点击管理关注";
  return "开启本场提醒";
});

const liveRoomUrl = computed(() => primaryLiveUrl(props.event, props.members));
const originalUrl = computed(() =>
  props.event.links.original && isAllowedLiveUrl(props.event.links.original) ? props.event.links.original : null,
);
const liveActionUrl = computed(() => liveRoomUrl.value ?? originalUrl.value);
const directReplayUrl = computed(() =>
  props.event.links.replay && isAllowedLiveUrl(props.event.links.replay) ? props.event.links.replay : null,
);
const replayUrl = computed(() => directReplayUrl.value ?? buildReplaySearchUrl(props.event, props.members, props.nowSec));

const statusTagClass = computed(() => {
  if (state.value === "cancelled") return "cancelled";
  if (state.value === "ended") return "ended";
  if (state.value === "live") return preLive.value ? "pre-live" : "dark";
  return "upcoming";
});

const lockedKey = ref<string | null>(null);
const openedKey = ref<string | null>(null);
let lockTimer: ReturnType<typeof setTimeout> | undefined;
let openTimer: ReturnType<typeof setTimeout> | undefined;

async function openExternal(key: string, url: string) {
  if (lockedKey.value === key) return;
  if (!isAllowedLiveUrl(url)) {
    emit("link-error", url);
    return;
  }
  lockedKey.value = key;
  clearTimeout(lockTimer);
  lockTimer = setTimeout(() => {
    if (lockedKey.value === key) lockedKey.value = null;
  }, 600);

  const ok = await openLiveLink(url);
  if (!ok) {
    emit("link-error", url);
    return;
  }
  openedKey.value = key;
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    if (openedKey.value === key) openedKey.value = null;
  }, 1300);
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
});
</script>

<template>
  <article
    class="ticket-wrap"
    :class="[state, { calm: reducedMotion, inactive: !pageActive }]"
    role="button"
    tabindex="0"
    :aria-label="liveTitle(event.title, event.label)"
    @click="emit('select', event)"
    @keydown.enter.self="emit('select', event)"
    @keydown.space.self.prevent="emit('select', event)"
  >
    <div class="ticket-paper">
      <i class="stripe" :style="{ background: stripeBg }" aria-hidden="true"></i>

      <div class="stub">
        <span v-if="showDate && dateHeader" class="stub-date">{{ dateHeader }}</span>
        <template v-if="event.allDay">
          <b class="stub-allday">全天</b>
          <span v-if="allDayDateText" class="stub-sub latin">{{ allDayDateText }}</span>
        </template>
        <template v-else>
          <b class="stub-time latin">{{ startClock }}</b>
          <span v-if="preLive" class="stub-sub pre">{{ statusText }}</span>
          <span v-else-if="endClock" class="stub-sub latin">– {{ endClock }}</span>
        </template>
      </div>

      <i class="perf" aria-hidden="true"></i>

      <div class="content">
        <div class="main">
          <div class="meta">
            <span v-if="memberBadges.length" class="members">
              <span class="avas" aria-hidden="true">
                <template v-for="m in memberBadges.slice(0, 5)" :key="m.id">
                  <CharacterAvatar v-if="m.characterId" :character="m.characterId" :size="20" class="mem-ava" />
                  <i v-else class="mem-dot" :style="{ background: m.color }"></i>
                </template>
              </span>
              <span class="mem-names">{{ memberNamesText }}</span>
            </span>
            <span v-if="event.label" class="ui-tag kind-tag">{{ event.label }}</span>
            <span class="ui-tag status-tag" :class="statusTagClass">{{ statusText }}</span>
          </div>
          <h4 class="title" :title="liveTitle(event.title, event.label)">{{ liveTitle(event.title, event.label) }}</h4>
        </div>

        <div v-if="state !== 'cancelled'" class="actions" @click.stop>
          <span
            v-if="stub" class="kept" :class="{ made: stub.makeup }" :style="{ '--band': stripeBgKept }"
            :title="`陪看 ${stay(stub.watchedSeconds)}`"
          >
            <Icon name="ticket" :size="13" /><b>NO.{{ String(stubNo ?? 0).padStart(3, "0") }}</b><i>{{ stay(stub.watchedSeconds) }}</i>
          </span>
          <button
            v-else-if="offer" type="button" class="ui-btn small primary makeup-key" :disabled="buying" @click="emit('makeup', offer)"
          >
            <Icon name="ticket" :size="13" />补票<small><Icon name="shard" :size="10" />{{ offer.price }}</small>
          </button>
          <template v-if="state === 'live'">
            <button
              v-if="liveActionUrl"
              type="button"
              class="ui-btn small primary"
              :class="{ pulse: !reducedMotion && pageActive && openedKey !== 'live' }"
              :disabled="lockedKey === 'live'"
              @click="openExternal('live', liveActionUrl)"
            >
              <template v-if="openedKey === 'live'">
                <Icon name="check" :size="14" />已打开
              </template>
              <template v-else-if="liveRoomUrl">
                <Icon name="tv" :size="14" />去直播间
              </template>
              <template v-else>
                <Icon name="external" :size="14" />查看原动态
              </template>
            </button>
            <button
              v-if="preLive"
              type="button"
              class="ui-btn small follow-key"
              :class="{ on: followed }"
              :aria-pressed="followed"
              :title="followTitle"
              @click="onFollowClick"
            >
              <Icon name="star5" :size="13" />{{ followed ? "已追播" : "提醒" }}
            </button>
          </template>

          <template v-else-if="state === 'upcoming'">
            <button
              type="button"
              class="ui-btn small follow-key"
              :class="{ on: followed }"
              :aria-pressed="followed"
              :title="followTitle"
              @click="onFollowClick"
            >
              <Icon name="star5" :size="13" />{{ followed ? "已追播" : "提醒" }}
            </button>
            <button
              v-if="originalUrl"
              type="button"
              class="ui-btn small ghost"
              :disabled="lockedKey === 'orig'"
              @click="openExternal('orig', originalUrl)"
            >
              <Icon :name="openedKey === 'orig' ? 'check' : 'external'" :size="13" />
              {{ openedKey === "orig" ? "已打开" : "原动态" }}
            </button>
          </template>

          <template v-else-if="state === 'ended'">
            <button
              v-if="replayUrl"
              type="button"
              class="ui-btn small"
              :disabled="lockedKey === 'replay'"
              @click="openExternal('replay', replayUrl)"
            >
              <Icon :name="openedKey === 'replay' ? 'check' : directReplayUrl ? 'play' : 'search'" :size="13" />
              {{ openedKey === "replay" ? "已打开" : directReplayUrl ? "看录播" : "搜录播" }}
            </button>
          </template>
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped>
.ticket-wrap {
  position: relative;
  cursor: pointer;
  border-radius: var(--radius-l);
  filter:
    drop-shadow(0 1px 2px rgba(var(--shadow-rgb), 0.06))
    drop-shadow(0 6px 14px rgba(var(--shadow-rgb), 0.1));
  transition: transform var(--dur-fast) var(--ease-out), opacity var(--dur-fast);
}
.ticket-wrap:hover {
  transform: translateY(-1px);
}
.ticket-wrap.calm {
  transition: none;
}
.ticket-wrap.calm:hover {
  transform: none;
}
.ticket-wrap.ended {
  opacity: 0.72;
}
.ticket-wrap.ended:hover,
.ticket-wrap.ended:focus-within {
  opacity: 1;
}
.ticket-wrap.cancelled {
  opacity: 0.78;
}
.ticket-wrap.inactive :deep(.ui-btn.pulse::after),
.ticket-wrap.calm :deep(.ui-btn.pulse::after) {
  animation: none;
  opacity: 0;
}

.ticket-paper {
  --x: 94px;
  --bite: 6px;
  position: relative;
  display: flex;
  align-items: stretch;
  min-height: 76px;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  -webkit-mask:
    radial-gradient(circle at var(--x) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at var(--x) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at var(--x) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at var(--x) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
}
.ticket-wrap.live .ticket-paper {
  background: linear-gradient(90deg, var(--c-50) 0, var(--surface) var(--x));
  --paper: 1;
  color: var(--ground-ink, currentColor);
}

.stripe {
  position: absolute;
  left: 6px;
  top: 10px;
  bottom: 10px;
  width: 4px;
  border-radius: 999px;
}

.stub {
  flex: none;
  width: var(--x);
  padding: 12px 10px 12px 18px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  gap: 2px;
}
.stub-date {
  font: 700 10px/1.2 var(--font);
  color: var(--coral-ink);
  white-space: nowrap;
}
.stub-time {
  font: 800 22px/1.05 var(--font-latin);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
  color: var(--ink);
}
.ticket-wrap.live .stub-time {
  color: var(--coral-ink);
}
.ticket-wrap.cancelled .stub-time,
.ticket-wrap.ended .stub-time {
  color: var(--ink-2);
}
.stub-allday {
  font: 800 var(--fs-strong)/1.2 var(--font);
  color: var(--ink);
}
.stub-sub {
  font: 700 var(--fs-caption)/1.2 var(--font);
  color: var(--ink-3);
  white-space: nowrap;
}
.stub-sub.latin {
  font: 800 var(--fs-label)/1.15 var(--font-latin);
  font-variant-numeric: tabular-nums;
}
.stub-sub.pre {
  color: var(--coral-ink);
  font-weight: 800;
}

.perf {
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: var(--x);
  width: 3px;
  margin-left: -1.5px;
  pointer-events: none;
  background: radial-gradient(circle, var(--c-300) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.ticket-wrap.live .perf {
  background: radial-gradient(circle, var(--c-400) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
  --paper: 0;
  color: var(--ground-ink, currentColor);
}

.content {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px 14px 16px;
}
.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.members {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
}
.avas {
  display: inline-flex;
  align-items: center;
  flex: none;
}
.mem-ava {
  border-radius: 50%;
  box-shadow: 0 0 0 1.5px var(--surface);
}
.mem-ava + .mem-ava,
.mem-ava + .mem-dot,
.mem-dot + .mem-ava,
.mem-dot + .mem-dot {
  margin-left: -5px;
}
.mem-dot {
  display: inline-block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  box-shadow: 0 0 0 1.5px var(--surface);
  flex: none;
}
.mem-names {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 700 var(--fs-label)/1.2 var(--font);
  color: var(--ink-2);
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

.title {
  margin: 0;
  font: 800 var(--fs-strong)/1.35 var(--font);
  color: var(--ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.ticket-wrap.cancelled .title {
  text-decoration: line-through;
  color: var(--ink-3);
}

.actions {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}
/* The live ticket the save kept of it: a little stub in its members' colours, its number and how long it stayed. */
.kept {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px 0 12px;
  box-sizing: border-box;
  border-radius: 6px;
  background: var(--surface);
  box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--c-300) 70%, transparent);
  color: var(--ink);
  font: 800 var(--fs-label)/1 var(--font-latin);
  white-space: nowrap;
  overflow: hidden;
}
.kept::before {
  content: "";
  position: absolute;
  inset: 0 auto 0 0;
  width: 4px;
  background: var(--band);
}
.kept b {
  font-weight: 800;
  letter-spacing: 0.02em;
}
.kept i {
  font-style: normal;
  color: var(--ink-3);
}
.kept.made b {
  color: #c43c3c;
}
.makeup-key small {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  margin-left: 4px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  opacity: 0.9;
}
.follow-key.on :deep(path) {
  fill: var(--c-600);
  stroke: var(--c-700);
}
.follow-key.on {
  color: var(--coral-ink);
}

@container panel (max-width: 760px) {
  .ticket-paper {
    --x: 84px;
  }
  .stub {
    padding: 10px 8px 10px 15px;
  }
  .stub-time {
    font-size: 20px;
  }
  .content {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    padding: 10px 12px 12px 14px;
  }
  .actions {
    justify-content: flex-start;
  }
}
</style>
