<script lang="ts">
import { availableMonitors } from "@tauri-apps/api/window";
import { compareVersions } from "../semver";
import { ensureShellInfo } from "../stores/update";
import { APP_VERSION } from "../version";

/** The last shell without the `next_monitor` command: an update bundle run on it cannot move the pet. */
const NO_NEXT_MONITOR = "1.3.1";

/** The menu offers the next monitor on a shell newer than NO_NEXT_MONITOR ([shell], else APP_VERSION) with
 *  [monitors] of at least two. */
export function nextMonitorShown(shell: string | null | undefined, monitors: number): boolean {
  return monitors >= 2 && (compareVersions(shell || APP_VERSION, NO_NEXT_MONITOR) ?? 0) > 0;
}

/** Whether the menu offers the next monitor now: the shell's version and the monitors, asked as it opens. */
export async function canSwitchMonitor(): Promise<boolean> {
  try {
    const [info, monitors] = await Promise.all([ensureShellInfo(), availableMonitors()]);
    return nextMonitorShown(info?.shellVersion, monitors.length);
  } catch {
    return false;
  }
}
</script>

<script setup lang="ts">
// The strip's menu, opened from the handle at the left end of the strip or of the own name plate: fold the strip,
// swap it for the name plate and back, toggle shard pops, pet lyrics, desktop lyrics and their lock, open the timer, todos or live schedule,
// or move the pet to the next monitor.
// It opens above the handle, or below where the screen ends above it. A docked pet's strip only comes out for a click,
// so there is nothing to fold.
import { nextTick, onMounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import { edgeShift } from "./lift";
import { STANDALONE } from "../edition";
import { noCalendar } from "../stores/liveCalendar";

/** `plate`: the own name plate stands in the strip's place. Lyric controls are null while the radio has no song. */
const props = withDefaults(defineProps<{
  plate: boolean; shardPop: boolean; docked?: boolean;
  petLyrics?: boolean | null; deskLyrics?: boolean | null; deskLocked?: boolean | null;
}>(), { petLyrics: null, deskLyrics: null, deskLocked: null });
defineEmits<{
  fold: []; swap: []; shardPop: []; petLyrics: []; deskLyrics: []; deskLocked: [];
  pomodoro: []; todo: []; schedule: []; nextMonitor: [];
}>();

const root = ref<HTMLElement>();
const down = ref(false);
/** Sideways from the handle when the strip is narrower than the menu and stands at the screen's right edge. */
const shift = ref(0);
/** The next monitor is offered: known only once the menu is open. */
const monitors = ref(false);
function place() {
  const el = root.value;
  const r = el?.getBoundingClientRect();
  if (r && r.top < 4) down.value = true;
  // The menu starts at the left of what it hangs from; its opening animation only moves it up and down.
  const parent = (el?.offsetParent as HTMLElement | null)?.getBoundingClientRect();
  if (el && parent) shift.value = edgeShift(parent.left, el.offsetWidth, window.innerWidth);
}
// The lock row can make the open menu taller.
watch(() => props.deskLyrics, place, { flush: "post" });
// Measured before the first paint, so the menu never shows cut off first; again once the next monitor comes in, as
// the menu is then taller and may be wider.
onMounted(() => {
  place();
  void canSwitchMonitor().then(async (shown) => {
    if (!shown) return;
    monitors.value = true;
    await nextTick();
    place();
  });
});
</script>

<template>
  <div
    ref="root" class="grip-menu" :class="{ down }" :style="shift ? { left: `${shift}px` } : undefined" role="menu"
    aria-label="任务栏" data-hit data-no-drag
  >
    <button v-if="!docked" type="button" role="menuitem" @click="$emit('fold')">
      <Icon name="fold" :size="16" /><span>收起任务栏</span>
    </button>
    <button type="button" role="menuitem" @click="$emit('swap')">
      <Icon name="swap" :size="16" /><span>{{ plate ? "换回任务栏" : "换成铭牌" }}</span>
    </button>
    <button v-if="!STANDALONE" type="button" role="menuitemcheckbox" :aria-checked="shardPop" @click="$emit('shardPop')">
      <Icon name="shard" :size="16" /><span>显示敲击碎片</span>
      <Icon class="tick" :class="{ on: shardPop }" name="check" :size="14" />
    </button>
    <button v-if="petLyrics != null" type="button" role="menuitemcheckbox" :aria-checked="petLyrics" @click="$emit('petLyrics')">
      <Icon name="lyrics" :size="16" /><span>桌宠歌词</span>
      <Icon class="tick" :class="{ on: petLyrics }" name="check" :size="14" />
    </button>
    <button v-if="deskLyrics != null" type="button" role="menuitemcheckbox" :aria-checked="deskLyrics" @click="$emit('deskLyrics')">
      <Icon name="music" :size="16" /><span>桌面歌词</span>
      <Icon class="tick" :class="{ on: deskLyrics }" name="check" :size="14" />
    </button>
    <button v-if="deskLyrics && deskLocked != null" type="button" role="menuitemcheckbox" :aria-checked="deskLocked" @click="$emit('deskLocked')">
      <Icon name="lock" :size="16" /><span>锁定桌面歌词</span>
      <Icon class="tick" :class="{ on: deskLocked }" name="check" :size="14" />
    </button>
    <button type="button" role="menuitem" @click="$emit('pomodoro')">
      <Icon name="tomato" :size="16" /><span>番茄钟</span>
    </button>
    <button type="button" role="menuitem" @click="$emit('todo')">
      <Icon name="todo" :size="16" /><span>待办</span>
    </button>
    <button v-if="!STANDALONE && !noCalendar" type="button" role="menuitem" @click="$emit('schedule')">
      <Icon name="tv" :size="16" /><span>直播日程</span>
    </button>
    <button v-if="monitors" type="button" role="menuitem" @click="$emit('nextMonitor')">
      <Icon name="external" :size="16" /><span>换到下一个显示器</span>
    </button>
  </div>
</template>

<style scoped>
.grip-menu {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 150px;
  padding: 4px;
  border-radius: 12px;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 1px 2px rgba(var(--shadow-rgb), 0.12), 0 8px 20px -6px rgba(var(--shadow-rgb), 0.35);
  font: 700 var(--fs-body)/1 var(--font);
  animation: rise-in var(--dur-base) var(--ease-out);
  cursor: default;
}
.grip-menu.down {
  top: calc(100% + 8px);
  bottom: auto;
  animation-name: drop-in;
}
.grip-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--dur-fast);
}
.grip-menu button:hover {
  background: var(--c-50);
  --paper: 1;
}
.grip-menu button:active {
  background: var(--c-100);
  --paper: 1;
}
.grip-menu button:focus-visible {
  outline: 2px solid var(--c-500);
  outline-offset: -2px;
}
.grip-menu .icon {
  color: var(--ink-2);
}
/* The font's ink sits below the middle of its line box; lifted, the label lines up with the icon. */
.grip-menu span {
  position: relative;
  top: -0.03em;
}
.grip-menu .tick {
  margin-left: auto;
  color: var(--c-600);
  visibility: hidden;
}
.grip-menu .tick.on {
  visibility: visible;
}
@keyframes rise-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}
@keyframes drop-in {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
}

:root[data-theme="circus"] .grip-menu {
  background: var(--surface);
  outline: 1px solid var(--rose-gold-edge);
  outline-offset: -1px;
}
:root[data-theme="circus"] .grip-menu .tick { color: var(--coral-ink); }
:root[data-theme="circus"] .grip-menu button + button { position: relative; }
:root[data-theme="circus"] .grip-menu button + button::before {
  content: "";
  position: absolute;
  inset: -1px 8px auto;
  height: 1px;
  background: color-mix(in srgb, var(--rose-gold-edge) 50%, var(--surface));
}
</style>
