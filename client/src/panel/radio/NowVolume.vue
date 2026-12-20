<script setup lang="ts">
// Volume control shared by the player bar and now-playing toolbar: a key that opens a paper popover with a mute toggle, a slider and the
// numeric level. Clicking outside or pressing Esc closes it.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { playerState } from "../../fm/player-store";
import { fm } from "../../radio/remote";
import Icon from "../../ui/Icon.vue";

defineProps<{ above?: boolean }>();

const wrap = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const open = ref(false);
const level = ref<number | null>(null);
const shownLevel = computed(() => level.value ?? (playerState.muted ? 0 : playerState.volume));
const percent = computed(() => Math.round(shownLevel.value * 100));

function onVolume(e: Event) {
  const v = (e.target as HTMLInputElement).valueAsNumber;
  level.value = v;
  void fm("setVolume", v);
}

function onDown(e: PointerEvent) {
  if (wrap.value?.contains(e.target as Node)) return;
  open.value = false;
}
function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  open.value = false;
  trigger.value?.focus();
}

watch(open, (isOpen) => {
  document.removeEventListener("pointerdown", onDown, true);
  window.removeEventListener("keydown", onKey, true);
  if (!isOpen) return;
  document.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDown, true);
  window.removeEventListener("keydown", onKey, true);
});
</script>

<template>
  <div ref="wrap" class="vol">
    <button
      ref="trigger"
      type="button"
      class="ui-btn small ghost key"
      :class="{ on: open }"
      title="音量"
      aria-label="音量"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click="open = !open"
    ><Icon :name="playerState.muted || !shownLevel ? 'mute' : 'sound'" :size="16" /></button>

    <Transition name="vol-pop">
      <div v-if="open" class="vol-pop" :class="{ above }" role="menu" aria-label="音量">
        <button
          type="button"
          class="ui-btn small ghost key"
          :class="{ on: playerState.muted }"
          :title="playerState.muted ? '取消静音' : '静音'"
          :aria-label="playerState.muted ? '取消静音' : '静音'"
          :aria-pressed="playerState.muted"
          @click="fm('toggleMute')"
        ><Icon :name="playerState.muted || !shownLevel ? 'mute' : 'sound'" :size="16" /></button>
        <input
          class="ui-range"
          type="range"
          min="0"
          max="1"
          step="0.01"
          :value="shownLevel"
          aria-label="音量"
          :style="{ '--fill': `${shownLevel * 100}%` }"
          @input="onVolume"
          @change="level = null"
        />
        <span class="pct">{{ percent }}</span>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.vol {
  position: relative;
}
.key {
  width: 28px;
  padding: 0;
}
.key.on {
  color: var(--coral-ink);
}
.vol-pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px 6px 6px;
  border-radius: var(--radius-m);
  background: var(--surface);
  --paper: 1;
  color: var(--ink);
  box-shadow: var(--shadow-paper);
}
.vol-pop.above {
  top: auto;
  bottom: calc(100% + 6px);
}
:root[data-theme="circus"] .vol-pop {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge), var(--shadow-paper);
}
.vol-pop .ui-range {
  width: 108px;
  flex: none;
}
.pct {
  min-width: 24px;
  text-align: right;
  font: 800 var(--fs-label)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink-2);
}
.vol-pop-enter-active,
.vol-pop-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
}
.vol-pop-enter-from,
.vol-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
@media (prefers-reduced-motion: reduce) {
  .vol-pop-enter-active,
  .vol-pop-leave-active {
    transition: opacity var(--dur-fast) ease;
  }
  .vol-pop-enter-from,
  .vol-pop-leave-to {
    transform: none;
  }
}
</style>
