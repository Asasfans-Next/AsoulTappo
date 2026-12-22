<script lang="ts">
export const LIVE_WIDTH = 264;
export const LIVE_HEIGHT = 86;
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { primaryLiveUrl } from "../calendar/links";
import { formatScheduleTime } from "../calendar/time";
import { liveTitle } from "../calendar/title";
import { DEFAULT_CALENDAR_MEMBERS } from "../calendar/types";
import { MEMBER_COLORS } from "../characterMeta";
import { openLiveLink } from "../composables/tauri";
import { liveCalendar } from "../stores/liveCalendar";
import { activeLiveAlert, dismissLiveAlert, holdLiveAlert, liveServerNowMs } from "../stores/liveCalendarClock";
import { settings } from "../stores/settings";
import { reducedMotion } from "../stores/theme";
import { openPanel } from "../stores/ui";
import CharacterAvatar from "../ui/CharacterAvatar.vue";
import Icon from "../ui/Icon.vue";
import PetBubble from "./PetBubble.vue";

const props = defineProps<{ shift: number; below: boolean; paused?: boolean }>();

const open = computed(() => !!activeLiveAlert.value && !props.paused);
const alert = computed(() => activeLiveAlert.value);
const members = computed(() => liveCalendar.value.snapshot?.members ?? DEFAULT_CALENDAR_MEMBERS);

const nowMs = ref(liveServerNowMs());
let tickTimer: ReturnType<typeof setInterval> | undefined;

function stopTick() {
  if (tickTimer !== undefined) {
    clearInterval(tickTimer);
    tickTimer = undefined;
  }
}

watch(
  open,
  (shown) => {
    stopTick();
    if (shown) {
      nowMs.value = liveServerNowMs();
      tickTimer = setInterval(() => {
        nowMs.value = liveServerNowMs();
      }, 15_000);
    }
  },
  { immediate: true },
);

const memberEntries = computed(() => {
  const ids = alert.value?.event.memberIds ?? [];
  return ids.map((id) => {
    const meta = members.value[id];
    const characterId = meta?.characterId ?? null;
    const name = meta?.name ?? id;
    const color = (characterId ? MEMBER_COLORS[characterId] : undefined) ?? "var(--c-600)";
    return { id, name, characterId, color };
  });
});

const isGroup = computed(() => {
  const ids = alert.value?.event.memberIds ?? [];
  return ids.length >= 5 || ids.includes("asoul");
});

const accentColor = computed(() => {
  if (isGroup.value) return "var(--c-600)";
  return memberEntries.value[0]?.color ?? "var(--c-600)";
});

const isLiveNow = computed(() => {
  const startAt = alert.value?.event.startAt;
  return startAt != null && nowMs.value >= startAt * 1000;
});

const timeBadge = computed(() => {
  const startAt = alert.value?.event.startAt;
  if (startAt == null) return "已开播";
  const leftMs = startAt * 1000 - nowMs.value;
  if (leftMs <= 0) return "已开播";
  const mins = Math.max(1, Math.ceil(leftMs / 60_000));
  return `${formatScheduleTime(startAt, settings.scheduleZone)} · 还有 ${mins} 分钟`;
});

const liveUrl = computed(() => (alert.value ? primaryLiveUrl(alert.value.event, members.value) : null));

const actionLocked = ref(false);
let lockTimer: ReturnType<typeof setTimeout> | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let hovered = false;

function onEnter() {
  hovered = true;
  holdLiveAlert(true);
}

function onLeave() {
  if (!hovered) return;
  hovered = false;
  holdLiveAlert(false);
}

watch(
  () => props.paused,
  (paused) => {
    if (paused && hovered) onLeave();
  },
);

watch(
  () => alert.value?.event.id,
  () => {
    clearTimeout(closeTimer);
    closeTimer = undefined;
  },
);

function onPrimary() {
  if (actionLocked.value || !alert.value) return;
  actionLocked.value = true;
  clearTimeout(lockTimer);
  clearTimeout(closeTimer);
  lockTimer = setTimeout(() => {
    actionLocked.value = false;
  }, 600);
  const url = liveUrl.value;
  if (url) void openLiveLink(url);
  else openPanel("schedule");
  closeTimer = setTimeout(() => {
    closeTimer = undefined;
    dismissLiveAlert(true);
  }, 300);
}

function onDismiss() {
  clearTimeout(closeTimer);
  closeTimer = undefined;
  dismissLiveAlert(true);
}

onBeforeUnmount(() => {
  stopTick();
  clearTimeout(lockTimer);
  clearTimeout(closeTimer);
  if (hovered) holdLiveAlert(false);
});
</script>

<template>
  <PetBubble :open="open" :width="LIVE_WIDTH" :shift="shift" :below="below">
    <div
      v-if="alert"
      class="live-ticket"
      :class="{ calm: reducedMotion }"
      :style="{ '--member-accent': accentColor }"
      role="status"
      @pointerenter="onEnter"
      @pointerleave="onLeave"
    >
      <div class="top">
        <div class="who">
          <span v-if="isGroup" class="group-pill">A-SOUL 团播</span>
          <template v-else-if="memberEntries.length === 1">
            <CharacterAvatar
              v-if="memberEntries[0]!.characterId"
              :character="memberEntries[0]!.characterId!"
              :size="20"
              class="single-avatar"
            />
            <span v-else class="mono-avatar" :style="{ '--dot-bg': memberEntries[0]!.color }">{{ memberEntries[0]!.name.slice(0, 1) }}</span>
            <span class="member-name">{{ memberEntries[0]!.name }}</span>
          </template>
          <div v-else-if="memberEntries.length >= 2" class="avatar-stack">
            <template v-for="m in memberEntries.slice(0, 4)" :key="m.id">
              <CharacterAvatar v-if="m.characterId" :character="m.characterId" :size="18" class="mini-avatar" />
              <span v-else class="mini-mono" :style="{ '--dot-bg': m.color }">{{ m.name.slice(0, 1) }}</span>
            </template>
          </div>
          <span v-else class="group-pill">直播提醒</span>
          <i class="dot" aria-hidden="true"></i>
        </div>
        <span class="time-pill" :class="{ live: isLiveNow }">{{ timeBadge }}</span>
      </div>

      <p class="title" :title="liveTitle(alert.event.title, alert.event.label)">{{ liveTitle(alert.event.title, alert.event.label) }}</p>

      <div class="acts">
        <button type="button" class="ui-btn small primary pulse go-btn" @click="onPrimary">
          <template v-if="liveUrl">
            <Icon name="tv" :size="13" />
            <span>去直播间</span>
          </template>
          <span v-else>查看日程</span>
        </button>
        <button type="button" class="ui-btn small" @click="onDismiss">知道了</button>
      </div>
    </div>
  </PetBubble>
</template>

<style scoped>
.live-ticket {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 20px;
}
.who {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.single-avatar {
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--c-100);
}
.mono-avatar {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--c-100);
  --paper: 1;
  color: var(--ink);
  font: 800 var(--fs-caption)/1 var(--font);
  flex: none;
}
.member-name {
  font: 800 var(--fs-label)/1 var(--font);
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.avatar-stack {
  display: inline-flex;
  align-items: center;
}
.mini-avatar,
.mini-mono {
  border-radius: 50%;
  box-shadow: 0 0 0 1.5px var(--surface);
}
.mini-avatar + .mini-avatar,
.mini-avatar + .mini-mono,
.mini-mono + .mini-avatar,
.mini-mono + .mini-mono {
  margin-left: -5px;
}
.mini-mono {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--c-100);
  --paper: 1;
  color: var(--ink);
  font: 800 10px/1 var(--font);
  flex: none;
}
.group-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
  font: 800 var(--fs-caption)/1 var(--font);
  white-space: nowrap;
}
.dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--member-accent, var(--c-600));
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--member-accent, var(--c-600)) 25%, transparent);
  animation: live-beat 1.2s var(--ease-out) infinite;
}
.calm .dot {
  animation: none;
}
@keyframes live-beat {
  50% {
    opacity: 0.35;
  }
}
.time-pill {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--c-50);
  --paper: 1;
  color: var(--ink-2);
  font: 700 var(--fs-caption)/1 var(--font);
  white-space: nowrap;
}
.time-pill.live {
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
  font-weight: 800;
}
.title {
  margin: 0;
  font: 800 var(--fs-body)/1.3 var(--font);
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.acts {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
}
.go-btn {
  flex: 1;
  min-width: 0;
}

:root[data-theme="circus"] .top {
  box-sizing: content-box;
  margin: -3px -5px 0;
  padding: 3px 7px;
  border-radius: var(--radius-m);
  background: var(--velvet-band);
  box-shadow: var(--velvet-band-rim);
  color: var(--surface);
}
:root[data-theme="circus"] .member-name { color: var(--surface); }
:root[data-theme="circus"] .group-pill { padding: 0; background: transparent; color: var(--surface); font-size: var(--fs-label); }
:root[data-theme="circus"] .time-pill:not(.live) { padding: 0; background: transparent; color: var(--rose-gold-ink); font-variant-numeric: tabular-nums; }
:root[data-theme="circus"] .time-pill.live { background: var(--surface); color: var(--c-700); }
:root[data-theme="circus"] .dot { background: var(--rose-gold-ink); box-shadow: none; }
:root[data-theme="circus"] .acts { padding-top: 0; }
</style>
