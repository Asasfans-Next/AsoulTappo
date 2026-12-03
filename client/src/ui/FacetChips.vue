<script setup lang="ts" generic="K extends string, O extends string">
// Toggle keys over two groups at once, a kind and what the save holds (FilterChips.vue picks one key of one row).
// Each group has one key on or none; a key that is on turns off again, and 全部 turns both groups off.
import { computed, ref } from "vue";

type Pick = { kind: K | "all"; own: O | "all" };
const props = defineProps<{
  kinds: readonly { id: K; label: string }[];
  owns: readonly { id: O; label: string }[];
  modelValue: Pick;
  label?: string;
}>();
const emit = defineEmits<{ "update:modelValue": [pick: Pick] }>();
const root = ref<HTMLElement>();
const none = computed(() => props.modelValue.kind === "all" && props.modelValue.own === "all");

const toggleKind = (id: K) => emit("update:modelValue", { ...props.modelValue, kind: props.modelValue.kind === id ? "all" : id });
const toggleOwn = (id: O) => emit("update:modelValue", { ...props.modelValue, own: props.modelValue.own === id ? "all" : id });

/** The arrow keys move along the keys; Enter and Space press them. */
function step(e: KeyboardEvent) {
  const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!by || !root.value) return;
  const keys = [...root.value.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const at = keys.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  e.preventDefault();
  keys[(at + by + keys.length) % keys.length]!.focus();
}
</script>

<template>
  <div ref="root" class="chips" role="group" :aria-label="label" @keydown="step">
    <button
      type="button" class="ui-chip" :aria-pressed="none" :class="{ on: none }"
      @click="emit('update:modelValue', { kind: 'all', own: 'all' })"
    >
      全部
    </button>
    <button
      v-for="o in kinds" :key="o.id" type="button" class="ui-chip" :aria-pressed="modelValue.kind === o.id"
      :class="{ on: modelValue.kind === o.id }" @click="toggleKind(o.id)"
    >
      {{ o.label }}
    </button>
    <button
      v-for="(o, i) in owns" :key="o.id" type="button" class="ui-chip" :aria-pressed="modelValue.own === o.id"
      :class="{ on: modelValue.own === o.id, apart: i === 0 }" @click="toggleOwn(o.id)"
    >
      {{ o.label }}
    </button>
  </div>
</template>

<style scoped>
/* As FilterChips: the bottom padding makes room for the keys' lip so a row of them centres with its neighbours. */
.chips {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 0 2px 3px;
  flex: none;
}
/* What the save holds goes with any kind: a little more room sets that group apart. */
.apart {
  margin-left: 6px;
}
</style>
