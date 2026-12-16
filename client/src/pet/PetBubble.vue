<script setup lang="ts">
// A paper bubble over a pet that takes the mouse, with click-through on too (src/hit.ts): the duel and its bets, a
// reminder, an invitation. Centered over the pet with its point at the
// head; [shift] moves the paper sideways to stay on screen, [below] puts it under the pet when there is no room above.
// [passive]: a bubble only to be read, which the mouse goes through. [yields]: a bubble that gives way to the others
// (the radio's line), so it is not counted among those that have something to say.
import { onBeforeUnmount, watch } from "vue";
import { openPetBubbles } from "./petBubbles";

const props = withDefaults(
  defineProps<{ open: boolean; width: number; shift?: number; below?: boolean; passive?: boolean; yields?: boolean }>(),
  { shift: 0, below: false, passive: false, yields: false },
);

let counted = false;
function count(on: boolean) {
  if (on === counted) return;
  counted = on;
  openPetBubbles.value += on ? 1 : -1;
}
watch(() => props.open && !props.passive && !props.yields, count, { immediate: true });
onBeforeUnmount(() => count(false));
</script>

<template>
  <div class="anchor" :class="{ below }">
    <Transition name="pop">
      <div
        v-if="open" class="bubble pet-bubble-paper" :class="{ passive }" :data-hit="passive ? undefined : 'keep'" :data-no-drag="passive ? undefined : ''"
        :style="{ width: `${width}px`, '--shift': `${shift}px` }"
      >
        <slot />
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.anchor { position: absolute; left: 50%; top: 0; width: 0; height: 0; z-index: 7; }
.anchor.below { top: 100%; }
.bubble {
  position: absolute; left: 0; bottom: 8px; padding: 8px 10px 10px; box-sizing: border-box;
  transform: translateX(calc(-50% + var(--shift))); border-radius: 14px; background: var(--surface);
  --paper: 1;
  box-shadow: 0 6px 16px -6px rgba(var(--shadow-rgb), 0.4); color: var(--ink);
}
.below .bubble { bottom: auto; top: 8px; }
.bubble.passive { pointer-events: none; }
/* The point stays on the pet when the paper shifts. */
.bubble::after {
  content: ""; position: absolute; left: calc(50% - var(--shift)); top: 100%; translate: -50% 0;
  border: 7px solid transparent; border-top-color: var(--surface); border-bottom: 0;
}
.below .bubble::after { top: auto; bottom: 100%; border: 7px solid transparent; border-bottom-color: var(--surface); border-top: 0; }
.pop-enter-active { transition: opacity var(--dur-fast), scale var(--dur-fast) var(--ease-pop); }
.pop-enter-from { opacity: 0; scale: 0.85; }
.pop-leave-active { transition: opacity var(--dur-base) var(--ease-in); }
.pop-leave-to { opacity: 0; }
</style>

<style>
/* The fixed-width and content-sized bubbles share a rim. The rotated square covers the seam at its base. */
:root[data-theme="circus"] .pet-bubble-paper {
  background: var(--surface);
  box-shadow: 0 0 0 1px var(--rose-gold-edge), 0 6px 16px -6px rgba(var(--shadow-rgb), 0.4);
}
:root[data-theme="circus"] .pet-bubble-paper::after {
  width: 9px;
  height: 9px;
  border: 0;
  translate: -50% -50%;
  rotate: 45deg;
  background: var(--surface);
  box-shadow: 1px 1px 0 var(--rose-gold-edge);
}
:root[data-theme="circus"] .below .pet-bubble-paper::after {
  translate: -50% 50%;
  rotate: 225deg;
}
</style>
