<script lang="ts">
/** A side was picked from the switch while it had the focus: the next page's switch takes the focus over. */
let carry = false;
</script>

<script setup lang="ts">
// The two sides of an event on the official photocards' page (官周), as two words under its title: its box of photocards
// and its signed poster, the side on show lit. Each side's page has a switch of its own in the same place by the title
// (PhotoStage.vue, PosterStage.vue).
import { onMounted, ref } from "vue";
import { arrowSelect } from "../../ui/focus";
import type { EventSide } from "./shop";

const props = defineProps<{
  side: EventSide;
  disabled?: boolean;
  /** It lies on a key visual, in white. */
  onPoster?: boolean;
}>();
const emit = defineEmits<{ pick: [side: EventSide] }>();

const SIDES = [{ id: "box", label: "小卡" }, { id: "poster", label: "海报" }] as const;
const root = ref<HTMLElement>();

function pick(to: EventSide): void {
  if (props.disabled || to === props.side) return;
  carry = !!root.value?.contains(document.activeElement);
  emit("pick", to);
}
onMounted(() => {
  if (!carry) return;
  carry = false;
  root.value?.querySelector<HTMLElement>("[aria-selected=true]")?.focus({ preventScroll: true });
});
</script>

<template>
  <div
    ref="root" class="side-switch" :class="{ 'on-poster': onPoster }" role="tablist" aria-label="小卡和海报"
    @keydown="arrowSelect($event, root)"
  >
    <template v-for="(s, i) in SIDES" :key="s.id">
      <i v-if="i" class="dot" aria-hidden="true">·</i>
      <button
        type="button" role="tab" :aria-selected="s.id === side" :tabindex="s.id === side ? 0 : -1" :disabled="disabled"
        @click="pick(s.id)"
      >
        {{ s.label }}
      </button>
    </template>
  </div>
</template>

<style scoped>
.side-switch {
  --lit: var(--ink);
  --dim: var(--ink-3);
  --near: var(--ink-2);
  display: inline-flex;
  align-items: center;
  font: 800 var(--fs-strong)/1 var(--font);
  letter-spacing: 0.1em;
  color: var(--dim);
}
/* On a key visual: white, held off light ground by a close edge of its own dark. */
.on-poster {
  --lit: #fff;
  --dim: rgb(255 255 255 / 0.68);
  --near: rgb(255 255 255 / 0.85);
  text-shadow: 0 0 1px color-mix(in srgb, var(--poster-dark, #10062e) 75%, transparent),
    0 1px 8px color-mix(in srgb, var(--poster-dark, #10062e) 80%, transparent);
}
button {
  padding: 4px 1px 4px 3px;
  border: 0;
  border-radius: var(--radius-s);
  background: none;
  font: inherit;
  letter-spacing: inherit;
  color: var(--dim);
  cursor: pointer;
  transition: color var(--dur-base);
}
button:hover:not(:disabled) {
  color: var(--near);
}
button[aria-selected="true"] {
  color: var(--lit);
  cursor: default;
}
button:disabled:not([aria-selected="true"]) {
  cursor: default;
}
.dot {
  padding: 0 2px;
  font-style: normal;
}
</style>
