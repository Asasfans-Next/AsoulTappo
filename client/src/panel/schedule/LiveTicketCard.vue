<script setup lang="ts">
// A broadcast of the schedule as a ticket: on the stub when it is and how long until then, on the rest who and what, and
// the keys for it. The one on now is the largest, with its members' faces on the stub and their colours along its top edge; one that is over
// has had its stub torn off and is smaller, its words as clear as before. Where the save has the live ticket of it (票夹)
// how long it stayed shows by the keys; where it missed it of late, a dashed 可补票 tag, which takes the page to
// that ticket in the folder, where it is made up for; while it is on, how far the save is to its ticket (观看). By its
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
import Icon from "../../ui/Icon.vue";
import { useWatchedSeconds } from "../tickets/useWatchedSeconds";
import { memberLook, splitTag, stayText } from "./memberLook";
import MemberFace from "./MemberFace.vue";
import {
  WEEKDAY_NAMES,
  eventDateKeys,
  formatScheduleTime,
  formatShortDate,
  formatTicketStatus,
  getTicketState,
  isPreLive,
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
    /** The save's live ticket of the broadcast. */
    stub?: LiveTicket;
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

const state = computed(() => getTicketState(props.event, props.nowSec, settings.scheduleZone));
const preLive = computed(() => isPreLive(props.event, props.nowSec, settings.scheduleZone));
const statusText = computed(() => formatTicketStatus(props.event, props.nowSec, settings.scheduleZone));
/** The kept ticket is in its members' colours even after the broadcast. */
const stripeBgKept = computed(() => resolveMemberStripe(props.event.memberIds, false, props.members));
const look = computed(() => memberLook(props.event.memberIds, props.members));
/** How the card is drawn: `now` on, `over` torn, `next` everything else (to come, about to start, cancelled). */
const shape = computed(() => (state.value === "ended" ? "over" : state.value === "live" && !preLive.value ? "now" : "next"));

const dateKeys = computed(() => eventDateKeys(props.event, settings.scheduleZone));
const dateHeader = computed(() => {
  const first = dateKeys.value[0];
  if (!first) return "";
  return `${formatShortDate(first)} ${WEEKDAY_NAMES[weekdayOfDateKey(first)]}`;
});
const startClock = computed(() =>
  props.event.startAt != null ? formatScheduleTime(props.event.startAt, settings.scheduleZone) : "--:--",
);
const allDayDateText = computed(() => {
  if (!dateKeys.value.length) return "";
  const first = dateKeys.value[0]!;
  const last = dateKeys.value[dateKeys.value.length - 1]!;
  const short = (k: string) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`;
  return first === last ? short(first) : `${short(first)}–${short(last)}`;
});

const names = computed(() => shownMemberIds(props.event.memberIds).map((id) => memberNameForId(id, props.members)).join("、"));
/** The title, and its own tag (3D, 歌舞) apart from it. */
const parts = computed(() => splitTag(liveTitle(props.event.title, props.event.label)));
const what = computed(() => parts.value.rest);
/** Who, and what kind of broadcast; and for one on now or over, when, which its stub does not say. */
const by = computed(() => [
  look.value.ids.length > 2 ? "A-SOUL" : names.value,
  props.event.label,
  parts.value.tag,
  shape.value === "now" ? statusText.value : "",
  shape.value === "now" ? `${startClock.value} 开始` : "",
  shape.value === "over" && !props.event.allDay ? startClock.value : "",
].filter(Boolean));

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
    :class="[state, shape, { calm: reducedMotion, inactive: !pageActive, torn: tearing, many: look.ids.length > 1 }]"
    :style="{ '--wash': look.wash }"
    role="button"
    tabindex="0"
    :aria-label="[what, names, statusText].filter(Boolean).join('，')"
    @click="emit('select', event)"
    @keydown.enter.self="emit('select', event)"
    @keydown.space.self.prevent="emit('select', event)"
  >
    <div class="ticket-paper">
      <div v-if="shape === 'now'" class="stub faces" aria-hidden="true">
        <MemberFace v-for="id in look.ids.slice(0, 3)" :id="id" :key="id" detail />
        <b v-if="!look.ids.length" class="stub-time latin">{{ event.allDay ? "全天" : startClock }}</b>
      </div>
      <div v-else-if="shape === 'next'" class="stub">
        <span v-if="showDate && dateHeader" class="stub-date">{{ dateHeader }}</span>
        <template v-if="event.allDay">
          <b class="stub-allday">全天</b>
          <span v-if="allDayDateText" class="stub-sub latin">{{ allDayDateText }}</span>
        </template>
        <template v-else>
          <b class="stub-time latin">{{ startClock }}</b>
          <span class="stub-sub" :class="{ soon: preLive }">{{ statusText }}</span>
        </template>
      </div>
      <i v-if="shape !== 'over'" class="perf" aria-hidden="true"></i>

      <div class="content">
        <span v-if="shape !== 'now' && look.ids.length" class="faces" aria-hidden="true">
          <MemberFace v-for="id in look.ids.slice(0, 3)" :id="id" :key="id" />
        </span>
        <div class="main">
          <p v-if="by.length" class="by"><span v-for="(b, n) in by" :key="n">{{ b }}</span></p>
          <h4 class="title" :title="what">{{ what }}</h4>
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
          <span v-if="stub && !tearing" class="kept" :class="{ made: stub.makeup }" :style="{ '--band': stripeBgKept }">
            <Icon name="ticket" :size="13" />{{ stub.makeup ? "已补票" : `观看 ${stayText(stub.watchedSeconds)}` }}
          </span>
          <span
            v-else-if="shownProgress" class="kept watching" :style="{ '--band': stripeBgKept, '--fill-bg': fillBg, '--fill': fill }"
          >
            <Icon name="ticket" :size="13" />观看 {{ watchedMin }}/{{ requiredMin }} 分<i class="fill" aria-hidden="true"></i>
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
.ticket-wrap.inactive :deep(.ui-btn.pulse::after),
.ticket-wrap.calm :deep(.ui-btn.pulse::after) {
  animation: none;
  opacity: 0;
}

.ticket-paper {
  --x: 92px;
  --bite: 6px;
  position: relative;
  display: flex;
  align-items: stretch;
  min-height: 72px;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ink);
  overflow: hidden;
  -webkit-mask:
    radial-gradient(circle at var(--x) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at var(--x) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  -webkit-mask-composite: source-in;
  mask:
    radial-gradient(circle at var(--x) 0, transparent var(--bite), #000 calc(var(--bite) + 0.5px)),
    radial-gradient(circle at var(--x) 100%, transparent var(--bite), #000 calc(var(--bite) + 0.5px));
  mask-composite: intersect;
}
/* ---- The stub: when, on a wash of the members' colours. */
.stub {
  position: relative;
  flex: none;
  width: var(--x);
  padding: 8px 6px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 5px;
  isolation: isolate;
}
.stub::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background: var(--wash);
  opacity: 0.26;
}
.stub-date {
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
  white-space: nowrap;
}
.stub-time {
  font: 800 25px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
}
.stub-allday {
  font: 800 var(--fs-number)/1 var(--font);
}
.stub-sub {
  font: 700 var(--fs-label)/1 var(--font);
  color: var(--ink-2);
  white-space: nowrap;
}
.stub-sub.latin {
  font-family: var(--font-latin);
  font-variant-numeric: tabular-nums;
}
.stub-sub.soon {
  padding: 3px 6px;
  border-radius: 5px;
  background: var(--c-500);
  --paper: 0;
  color: var(--ink);
}
.ticket-wrap.cancelled .stub::before {
  background: var(--c-200);
  opacity: 1;
}
.ticket-wrap.cancelled .stub-sub {
  color: var(--bad-ink);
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
}

/* ---- Who and what. */
.content {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 14px 0 12px;
}
.faces {
  flex: none;
  align-self: flex-end;
  display: flex;
  align-items: flex-end;
}
.content > .faces > .member-face {
  width: 50px;
}
.many .content > .faces > .member-face {
  width: 40px;
}
.content > .faces > .member-face + .member-face {
  margin-left: -13px;
}
.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 0;
}
.by {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  margin: 0;
  font: 700 var(--fs-label)/1.3 var(--font);
  color: var(--ink-2);
}
.title {
  margin: 0;
  font: 800 15px/1.35 var(--font);
  color: var(--ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.ticket-wrap.cancelled .title {
  text-decoration: line-through;
  color: var(--ink-3);
}

/* ---- On now: the largest, their faces on the stub and their colours full along the top edge only. */
.ticket-wrap.now .ticket-paper {
  --x: 132px;
  min-height: 124px;
}
.now .ticket-paper::after {
  content: "";
  position: absolute;
  inset: 0 0 auto;
  height: 5px;
  background: var(--wash);
  pointer-events: none;
}
.now .stub.faces {
  flex-direction: row;
  align-self: stretch;
  align-items: flex-end;
  gap: 0;
  padding: 10px 0 0;
}
.now .stub > .member-face {
  width: 116px;
}
.now.many .stub > .member-face {
  width: 62px;
}
.now .stub > .member-face + .member-face {
  margin-left: -22px;
}
.now .content {
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 8px;
  padding: 12px 16px;
}
.now .main {
  flex: none;
  width: 100%;
  padding: 0;
}
.now .title {
  font-size: 19px;
  line-height: 1.3;
}
.now .actions {
  justify-content: flex-start;
}
/* ---- Over: the stub is torn off, and what is left lies flat and faint; what can still be done with it does not. */
.ticket-wrap.over {
  filter: none;
}
.over .ticket-paper {
  min-height: 58px;
  border-radius: 0 var(--radius-m) var(--radius-m) 0;
  background: color-mix(in srgb, var(--c-100) 50%, transparent);
  -webkit-mask: conic-gradient(from 45deg at left, transparent, #000 1deg 89deg, transparent 90deg) 0 50% / 100% 11px repeat-y;
  mask: conic-gradient(from 45deg at left, transparent, #000 1deg 89deg, transparent 90deg) 0 50% / 100% 11px repeat-y;
}
.over .content {
  padding-left: 16px;
}
.over .content > .faces > .member-face {
  width: 44px;
}
.over.many .content > .faces > .member-face {
  width: 34px;
}
.over .main {
  gap: 2px;
  padding: 8px 0;
}
.over .title {
  font-size: var(--fs-strong);
  color: var(--ink-2);
}
.over .content > .faces {
  opacity: 0.5;
  transition: opacity var(--dur-fast);
}
.over:hover .content > .faces {
  opacity: 1;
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
  font: 800 var(--fs-label)/1 var(--font);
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
.stub {
  transition: opacity var(--dur-base);
}
.ticket-wrap.torn .stub {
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
  fill: currentColor;
}

/* On the dark sheet the dark hair would be lost: each face stands on its member's colour. */
:root[data-theme="aulos"] .content > .faces > .member-face {
  border-radius: 10px 10px 0 0;
  background: color-mix(in srgb, var(--m) 40%, #3a3a42);
  overflow: hidden;
}
:root[data-theme="circus"] .ticket-wrap {
  filter:
    drop-shadow(0 1px 2px rgba(var(--c-900-rgb), 0.08))
    drop-shadow(0 6px 14px rgba(var(--c-900-rgb), 0.12));
}
:root[data-theme="circus"] .ticket-paper {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .over .ticket-paper {
  box-shadow: none;
}
:root[data-theme="circus"] .perf {
  background: radial-gradient(circle, var(--rose-gold-edge) 1.1px, transparent 1.5px) 50% 0 / 3px 6px repeat-y;
}
:root[data-theme="circus"] .kept {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge);
}
:root[data-theme="circus"] .owed {
  border-color: var(--rose-gold-edge);
}
:root[data-theme="circus"] .owed:hover,
:root[data-theme="circus"] .owed:focus-visible {
  border-color: var(--c-700);
}
</style>
