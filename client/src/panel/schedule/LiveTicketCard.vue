<script setup lang="ts">
// A broadcast of the schedule as a ticket: when, who, what, and the keys for it. Where the save has the live ticket of it
// (票夹) the ticket it kept shows by the keys; where it missed it of late, a dashed 可补票 tag, which takes the page to
// that ticket in the folder, where it is made up for; while it is on, how far the save is to its ticket (陪看). By its
// title, asoul.love's emoji reactions to it, which open asoul.love on its day, where they are added.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { LiveTicket, TicketMakeupOffer } from "../../net/api";
import type { TicketProgress } from "../../stores/tickets";
import {
  DEFAULT_CALENDAR_MEMBERS,
  type CalendarEventItem,
  type CalendarMember,
  type CalendarReaction,
} from "../../calendar/types";
import { asoulLoveDayUrl, buildReplaySearchUrl, isAllowedLiveUrl, primaryLiveUrl } from "../../calendar/links";
import { liveTitle } from "../../calendar/title";
import { openLiveLink } from "../../composables/tauri";
import { isEventFollowed, isEventStarred, toggleEventStar } from "../../stores/liveCalendar";
import { settings } from "../../stores/settings";
import { reducedMotion } from "../../stores/theme";
import { EASE_IN_OUT, EASE_OUT } from "../../ui/motion";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Icon from "../../ui/Icon.vue";
import { useWatchedSeconds } from "../tickets/useWatchedSeconds";
import {
  GROUP_DOT_BG,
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
    /** The broadcast missed of late, which can still be made up for in the folder. */
    offer?: TicketMakeupOffer;
    /** The broadcast is on and the desk online: its ticket's seconds as the folder read at [readAt] (ms) had them. */
    progress?: TicketProgress;
    /** The folder's key, which an earned stub flies to. */
    ticketKey?: () => HTMLElement | null | undefined;
    /** asoul.love's reactions to the broadcast; none for one that is not asoul.love's. */
    reactions?: readonly CalendarReaction[];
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
  /** The 可补票 tag: the ticket of this broadcast in the folder. */
  find: [eventId: string];
  /** The stub earned in sight has torn off and is on its way to the folder's key; then it is there. */
  tear: [eventId: string];
  landed: [eventId: string];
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
      color: id === "asoul" ? GROUP_DOT_BG : memberColorForId(id, props.members) ?? "var(--c-400)",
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

/** The reactions as the tag shows them: three at most, the third a count of the rest where there are more. */
const loveUrl = computed(() => (props.reactions ? asoulLoveDayUrl(props.event) : null));
const reactsShown = computed(() => {
  const all = props.reactions ?? [];
  return all.length > 3 ? all.slice(0, 2) : all;
});
const reactsMore = computed(() => (props.reactions?.length ?? 0) - reactsShown.value.length);
const reactsText = computed(() => (props.reactions ?? []).map((r) => `${r.emoji} ${r.count}`).join("  "));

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

// ---------------------------------------------------------------- the ticket being earned, and its stub tearing off
type Progress = TicketProgress;
const wrapEl = ref<HTMLElement>();
/** From the moment the ticket comes until its stub is at the folder's key, the progress stays up, full. */
const tearing = ref(false);
const held = ref<Progress | null>(null);
/** Only while the broadcast is on: a folder read before it ended keeps its entry until the next read. */
const liveProgress = computed(() => (state.value === "live" && !preLive.value ? props.progress : undefined));
const shownProgress = computed(() => (tearing.value ? held.value : liveProgress.value) ?? null);
const liveSec = useWatchedSeconds(() => liveProgress.value, () => props.event.endAt, () => props.pageActive);
const watchedSec = computed(() => (tearing.value ? held.value?.required ?? 0 : liveSec.value));
const watchedMin = computed(() => Math.floor(watchedSec.value / 60));
const requiredMin = computed(() => Math.ceil((shownProgress.value?.required ?? 0) / 60));
const fill = computed(() => (shownProgress.value ? watchedSec.value / shownProgress.value.required : 0));
/** The members' colours along the fill, left to right. */
const fillBg = computed(() => stripeBgKept.value.replace("linear-gradient(180deg", "linear-gradient(90deg"));

// The ticket came for a broadcast whose progress was up: its stub tears off along the perforation and flies to the folder.
watch(() => [props.stub, liveProgress.value] as const, ([stub, progress], [hadStub, had]) => {
  if (stub && !hadStub && had && !progress && !stub.makeup) void tearOff(had);
});

function inSight(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  const view = el.closest(".ui-scroll")?.getBoundingClientRect();
  return !view || (r.bottom > view.top && r.top < view.bottom);
}

async function tearOff(from: Progress): Promise<void> {
  const wrap = wrapEl.value;
  const key = props.ticketKey?.();
  const overlay = wrap?.closest(".panel")?.querySelector(".panel-overlay");
  if (!wrap || !key || !overlay || reducedMotion.value || !props.pageActive || !inSight(wrap) || !inSight(key)) return;
  const id = props.event.id;
  held.value = from;
  tearing.value = true;
  emit("tear", id);
  try {
    await flyStub(wrap, key, overlay);
  } finally {
    tearing.value = false;
    held.value = null;
    emit("landed", id);
  }
}

const TEAR_MS = 180;
const FLY_MS = 520;
const FLY_STEPS = 8;
/**
 * A copy of the card cut at its perforation, so the half notches are its torn edge, laid over it in the panel overlay
 * (scrolling sheets would clip it). It pulls away from the perforation, then arcs to the key, shrinking, and fades
 * as it lands. It never turns: the stub carries text.
 */
async function flyStub(wrap: HTMLElement, key: HTMLElement, overlay: Element): Promise<void> {
  const paper = wrap.querySelector<HTMLElement>(".ticket-paper");
  if (!paper) return;
  const box = wrap.getBoundingClientRect();
  const base = overlay.getBoundingClientRect();
  const x = parseFloat(getComputedStyle(paper).getPropertyValue("--x")) || 94;
  const ghost = wrap.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("tabindex");
  ghost.removeAttribute("role");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, {
    position: "absolute",
    left: `${box.left - base.left}px`,
    top: `${box.top - base.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    margin: "0",
    clipPath: `inset(0 ${box.width - x}px 0 0)`,
    transformOrigin: `${x / 2}px 50%`,
    transition: "none",
    pointerEvents: "none",
    zIndex: "45",
  });
  overlay.append(ghost);
  try {
    const pull = { x: -8, y: 4 };
    await ghost.animate([{ transform: "none" }, { transform: `translate(${pull.x}px, ${pull.y}px)` }],
      { duration: TEAR_MS, easing: EASE_OUT, fill: "forwards" }).finished;
    const to = key.getBoundingClientRect();
    const dx = to.left + to.width / 2 - (box.left + x / 2);
    const dy = to.top + to.height / 2 - (box.top + box.height / 2);
    const scale = Math.min(1, 24 / box.height);
    const lift = Math.min(80, 20 + Math.hypot(dx, dy) * 0.15);
    // Sampled from a quadratic curve whose control point sits above the midpoint.
    const frames: Keyframe[] = Array.from({ length: FLY_STEPS + 1 }, (_, i) => {
      const t = i / FLY_STEPS;
      const px = pull.x + (dx - pull.x) * t;
      const py = pull.y + (dy - pull.y) * t - 4 * lift * t * (1 - t);
      const s = 1 + (scale - 1) * t;
      return { transform: `translate(${px}px, ${py}px) scale(${s})`, opacity: t < 0.75 ? 1 : 1 - (t - 0.75) * 4 };
    });
    await ghost.animate(frames, { duration: FLY_MS, easing: EASE_IN_OUT, fill: "forwards" }).finished;
  } catch {
    // Cancelled: the stub is at the folder anyway.
  } finally {
    ghost.remove();
  }
}

onBeforeUnmount(() => {
  clearTimeout(lockTimer);
  clearTimeout(openTimer);
  // A stub still on its way when the card goes (another day picked): it is at the folder now, as an event sent once the
  // card is gone reaches nobody.
  if (tearing.value) emit("landed", props.event.id);
});
</script>

<template>
  <article
    ref="wrapEl"
    class="ticket-wrap"
    :class="[state, { calm: reducedMotion, inactive: !pageActive, torn: tearing }]"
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
          <button
            v-if="reactions && loveUrl" type="button" class="reacts" :class="{ none: !reactions.length }"
            :title="reactsText || 'asoul.love'" :aria-label="reactsText ? `asoul.love 上的表情 ${reactsText}` : '去 asoul.love 回应'"
            :disabled="lockedKey === 'love'" @click.stop="openExternal('love', loveUrl)"
          >
            <span v-for="r in reactsShown" :key="r.emoji" class="react"><i>{{ r.emoji }}</i><b class="latin">{{ r.count }}</b></span>
            <span v-if="reactsMore" class="react more latin">+{{ reactsMore }}</span>
            <Icon v-if="!reactions.length" name="react" :size="13" />
          </button>
        </div>

        <div v-if="state !== 'cancelled'" class="actions" @click.stop>
          <span
            v-if="stub && !tearing" class="kept" :class="{ made: stub.makeup }" :style="{ '--band': stripeBgKept }"
            :title="`陪看 ${stay(stub.watchedSeconds)}`"
          >
            <Icon name="ticket" :size="13" /><b>NO.{{ String(stubNo ?? 0).padStart(3, "0") }}</b><i>{{ stay(stub.watchedSeconds) }}</i>
          </span>
          <span
            v-else-if="shownProgress" class="kept watching" :style="{ '--band': stripeBgKept, '--fill-bg': fillBg, '--fill': fill }"
          >
            <Icon name="ticket" :size="13" /><b>陪看 {{ watchedMin }}/{{ requiredMin }} 分</b><i class="fill" aria-hidden="true"></i>
          </span>
          <button v-else-if="offer" type="button" class="owed" @click="emit('find', offer.eventId)">
            <Icon name="ticket" :size="13" />可补票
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
/* The ticket being earned: a tonal well with the members' band, filling along its foot in their colours. */
.kept.watching {
  background: var(--c-100);
  --paper: 1;
  box-shadow: none;
  color: var(--ink);
}
.kept.watching .fill {
  position: absolute;
  left: 4px;
  right: 0;
  bottom: 0;
  height: 3px;
  background: var(--fill-bg);
  clip-path: inset(0 calc((1 - var(--fill)) * 100%) 0 0);
  transition: clip-path 1s linear;
}
.ticket-wrap.calm .kept.watching .fill {
  transition: none;
}
/* The stub is torn off and on its way to the folder (flyStub): the card waits without it, and it comes back. */
.stub,
.stripe {
  transition: opacity var(--dur-base);
}
.ticket-wrap.torn .stub,
.ticket-wrap.torn .stripe {
  opacity: 0;
  transition: none;
}
/* asoul.love's emoji reactions under the title, as asoul.love has them: a tag pressed to react there; a face with a
   plus while there are none. */
.reacts {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 18px;
  padding: 0 7px;
  box-sizing: border-box;
  border: none;
  border-radius: var(--radius-s);
  background: color-mix(in srgb, var(--c-100) 60%, transparent);
  --paper: 1;
  color: var(--ink-2);
  font: 800 var(--fs-caption)/1 var(--font);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--dur-fast), transform var(--dur-fast) var(--ease-out);
}
.reacts.none {
  padding: 0 5px;
  color: var(--ink-3);
}
.react {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.react i {
  font: normal 12px/1 "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", var(--font);
}
.react.more {
  color: var(--ink-3);
}
.reacts:hover,
.reacts:focus-visible {
  background: var(--c-100);
  transform: translateY(-1px);
}
.reacts:focus-visible {
  outline: 2px solid var(--c-400);
  outline-offset: 2px;
}
.ticket-wrap.calm .reacts {
  transition: none;
  transform: none;
}
/* Missed of late and still to be made up for, in the folder: a quiet dashed tag that leads there. */
.owed {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 1.5px dashed var(--c-400);
  border-radius: 6px;
  background: none;
  color: var(--coral-ink);
  font: 800 var(--fs-label)/1 var(--font);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--dur-fast), border-color var(--dur-fast);
}
.owed:hover,
.owed:focus-visible {
  border-color: var(--c-500);
  background: color-mix(in srgb, var(--c-100) 60%, transparent);
}
.owed:focus-visible {
  outline: 2px solid var(--c-400);
  outline-offset: 2px;
}
.ticket-wrap.calm .owed {
  transition: none;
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
:root[data-theme="circus"] .ticket-wrap {
  filter:
    drop-shadow(0 1px 2px rgba(var(--c-900-rgb), 0.08))
    drop-shadow(0 6px 14px rgba(var(--c-900-rgb), 0.12));
}
:root[data-theme="circus"] .ticket-paper {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .ticket-wrap.live .ticket-paper {
  background: linear-gradient(90deg, var(--c-100) 0, var(--surface) var(--x));
  box-shadow: inset 0 0 0 1px var(--c-700);
}
:root[data-theme="circus"] .perf {
  background: radial-gradient(circle, var(--rose-gold-edge) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
}
:root[data-theme="circus"] .ticket-wrap.live .perf {
  background: radial-gradient(circle, var(--c-700) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
}
:root[data-theme="circus"] .status-tag.pre-live {
  --tag-bg: var(--velvet);
  --tag-fg: var(--surface);
}
:root[data-theme="circus"] .kept {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .kept.made b {
  color: var(--c-700);
}
:root[data-theme="circus"] .owed {
  border-color: var(--rose-gold-edge);
}
:root[data-theme="circus"] .owed:hover,
:root[data-theme="circus"] .owed:focus-visible {
  border-color: var(--c-700);
}
:root[data-theme="circus"] .follow-key.on :deep(path) {
  fill: var(--c-700);
  stroke: var(--c-800);
}
</style>
