<script setup lang="ts">
// The strip's menu, opened from the handle at the left end of the strip or of the own name plate: fold the strip,
// swap it for the name plate and back, the shard pops, the tomato timer's page and the todos' window. It opens above the handle, or below
// where the screen ends above it. A docked pet's strip only comes out for a click, so there is nothing to fold.
import { onMounted, ref } from "vue";
import Icon from "../ui/Icon.vue";
import { edgeShift } from "./lift";
import { STANDALONE } from "../edition";
import { noCalendar } from "../stores/liveCalendar";

/** `plate`: the own name plate stands in the strip's place. `docked`: the strip of a docked pet. */
defineProps<{ plate: boolean; shardPop: boolean; docked?: boolean }>();
defineEmits<{ fold: []; swap: []; shardPop: []; pomodoro: []; todo: []; schedule: [] }>();

const root = ref<HTMLElement>();
const down = ref(false);
/** Sideways from the handle when the strip is narrower than the menu and stands at the screen's right edge. */
const shift = ref(0);
// Measured before the first paint, so the menu never shows cut off first.
onMounted(() => {
  const el = root.value;
  const r = el?.getBoundingClientRect();
  if (r && r.top < 4) down.value = true;
  // The menu starts at the left of what it hangs from; its opening animation only moves it up and down.
  const parent = (el?.offsetParent as HTMLElement | null)?.getBoundingClientRect();
  if (el && parent) shift.value = edgeShift(parent.left, el.offsetWidth, window.innerWidth);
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
    <button type="button" role="menuitem" @click="$emit('pomodoro')">
      <Icon name="tomato" :size="16" /><span>番茄钟</span>
    </button>
    <button type="button" role="menuitem" @click="$emit('todo')">
      <Icon name="todo" :size="16" /><span>待办</span>
    </button>
    <button v-if="!STANDALONE && !noCalendar" type="button" role="menuitem" @click="$emit('schedule')">
      <Icon name="tv" :size="16" /><span>直播日程</span>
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
}
.grip-menu button:active {
  background: var(--c-100);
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
</style>
