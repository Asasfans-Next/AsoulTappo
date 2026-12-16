<script setup lang="ts">
// A paper plate of status keys hung under the strip or the own name tag, like the quick emotes. Where the screen ends
// below it, it opens upwards instead, above `ceiling` (over the pet's head) as the quick emotes do.
import { ref } from "vue";
import StatusKeys from "../ui/StatusKeys.vue";
import { useLift } from "./lift";

const props = defineProps<{ modelValue: string; ceiling?: number }>();
defineEmits<{ "update:modelValue": [id: string] }>();

const root = ref<HTMLElement>();
const { up, style: lift } = useLift(root, () => props.ceiling);
</script>

<template>
  <div ref="root" class="status-dock" :class="{ up }" :style="lift" data-hit data-no-drag>
    <StatusKeys :model-value="modelValue" @update:model-value="(id) => $emit('update:modelValue', id)" />
  </div>
</template>

<style scoped>
.status-dock {
  position: absolute;
  left: 50%;
  top: calc(100% + 10px);
  transform: translateX(calc(-50% + var(--shift, 0px)));
  z-index: 20;
  padding: 6px;
  border-radius: 14px;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 1px 2px rgba(var(--shadow-rgb), 0.12), 0 8px 20px -6px rgba(var(--shadow-rgb), 0.35);
  font-family: var(--font);
  animation: drop-in var(--dur-base) var(--ease-out);
  cursor: default;
}
.status-dock.up {
  top: auto;
  bottom: calc(100% + 10px);
  animation-name: rise-in;
}
@keyframes drop-in {
  from {
    opacity: 0;
    transform: translate(calc(-50% + var(--shift, 0px)), -8px);
  }
}
@keyframes rise-in {
  from {
    opacity: 0;
    transform: translate(calc(-50% + var(--shift, 0px)), 8px);
  }
}

:root[data-theme="circus"] .status-dock {
  background: var(--surface);
  outline: 1px solid var(--rose-gold-edge);
  outline-offset: -1px;
}
:root[data-theme="circus"] .status-dock :deep(.grid) { border-color: var(--c-200); }
:root[data-theme="circus"] .status-dock :deep([aria-checked="true"]) { background: var(--velvet); color: var(--surface); }
</style>
