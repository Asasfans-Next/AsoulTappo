<script setup lang="ts">
// Over the pet while the server refuses this version (stores/outdated.ts): taps earn nothing until the update is in.
// It stays until a request goes through again; the key opens the panel, where the update dialog waits.
import { ref } from "vue";
import { useCentredShift, type PetMiddle } from "./centredShift";

const props = defineProps<{ middle?: PetMiddle }>();
const emit = defineEmits<{ open: [] }>();
const paper = ref<HTMLElement>();
const shift = useCentredShift(paper, () => props.middle);
</script>

<template>
  <div class="anchor">
    <div ref="paper" class="outdated pet-bubble-paper" data-hit="keep" data-no-drag role="alert" :style="{ '--shift': `${shift}px` }">
      <p>需要更新</p>
      <small>更新后敲击才会计入碎片</small>
      <div class="actions">
        <button type="button" class="ui-btn small primary" @click="emit('open')">更新</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.anchor { position: absolute; left: 50%; top: 0; width: 0; height: 0; z-index: 6; }
.outdated {
  position: absolute; left: 0; bottom: 8px; width: max-content; max-width: 240px; padding: 8px 10px;
  transform: translateX(calc(-50% + var(--shift, 0px))); border-radius: 14px; background: var(--surface);
  --paper: 1;
  box-shadow: 0 6px 16px -6px rgba(var(--shadow-rgb), 0.4); color: var(--ink);
}
/* The point stays on the pet when the paper shifts. */
.outdated::after {
  content: ""; position: absolute; left: calc(50% - var(--shift, 0px)); top: 100%; translate: -50% 0;
  border: 7px solid transparent; border-top-color: var(--surface); border-bottom: 0;
}
.outdated p { margin: 0 0 2px; font: 800 var(--fs-label)/1.35 var(--font); }
.outdated small { display: block; margin: 0 0 6px; font: 700 var(--fs-caption)/1.35 var(--font); color: var(--ink-2); }
.actions { display: flex; align-items: center; gap: 6px; }
</style>
