<script setup lang="ts" generic="T extends string">
import { computed, onDeactivated, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import RadioMenu from "./RadioMenu.vue";

const props = defineProps<{
  label: string;
  options: readonly { value: T; label?: string; count?: number }[];
  value?: T | null;
  multiple?: readonly T[];
  clearable?: boolean;
  grid?: boolean;
}>();
const emit = defineEmits<{ pick: [value: T]; clear: [] }>();
const anchor = ref<HTMLButtonElement>();
const open = ref(false);
const chosen = computed(() => props.options.find((item) => item.value === props.value));
const selected = (value: T) => props.multiple ? props.multiple.includes(value) : props.value === value;

function choose(value: T) {
  if (!props.multiple) {
    open.value = false;
    anchor.value?.focus();
  }
  if (props.clearable && selected(value)) emit("clear");
  else emit("pick", value);
}
onDeactivated(() => { open.value = false; });
</script>

<template>
  <span class="picker">
    <button
      ref="anchor" type="button" class="ui-chip" :class="{ on: (clearable && chosen) || multiple?.length }"
      aria-haspopup="menu" :aria-expanded="open" :aria-label="label" :title="!clearable && !multiple ? label : undefined"
      @click="open = !open"
    >
      <template v-if="multiple">{{ label }}<span v-if="multiple.length">{{ multiple.length }}</span></template>
      <template v-else-if="chosen">{{ clearable ? label + ' · ' : '' }}{{ chosen.label ?? chosen.value }}</template>
      <template v-else>{{ label }}</template>
      <Icon name="down" :size="14" />
    </button>
    <button
      v-if="clearable && chosen" type="button" class="ui-btn small ghost clear"
      :title="'清除' + label" :aria-label="'清除' + label" @click="emit('clear'); anchor?.focus()"
    ><Icon name="close" :size="14" /></button>
    <RadioMenu :open="open" :anchor="anchor" :items="[]" :label="label" @close="open = false">
      <div class="choices ui-scroll" :class="{ grid }">
        <button
          v-if="multiple" type="button" class="choice" role="menuitemcheckbox" :aria-checked="!multiple.length" @click="emit('clear')"
        >全部成员<Icon v-if="!multiple.length" name="check" :size="14" /></button>
        <button
          v-for="item in options" :key="item.value" type="button" class="choice"
          :role="multiple ? 'menuitemcheckbox' : 'menuitemradio'" :aria-checked="selected(item.value)"
          :disabled="clearable && item.count === 0 && !selected(item.value)" @click="choose(item.value)"
        >
          <span>{{ item.label ?? item.value }}</span>
          <small v-if="item.count !== undefined">{{ item.count.toLocaleString("zh-CN") }}</small>
          <Icon v-if="selected(item.value)" name="check" :size="14" />
        </button>
      </div>
    </RadioMenu>
  </span>
</template>

<style scoped>
.picker { display: inline-flex; align-items: center; flex: none; gap: 2px; }
.clear { width: 28px; padding: 0; }
.choices { display: grid; gap: 2px; max-height: 300px; overflow-y: auto; }
.grid { grid-template-columns: repeat(2, 1fr); width: 280px; }
.choice {
  display: flex; align-items: center; gap: 5px; height: 28px; padding: 0 7px; border: 0; border-radius: var(--radius-s);
  background: none; color: var(--ink); font: 600 var(--fs-label) var(--font); cursor: pointer; white-space: nowrap;
}
.choice small { margin-left: auto; font: 800 var(--fs-body) var(--font-latin); color: var(--ink-3); }
.choice[aria-checked="true"] { color: var(--coral-ink); background: var(--c-100); --paper: 1; }
.choice:hover:enabled, .choice:focus-visible { background: var(--c-50); --paper: 1; outline-offset: -2px; }
.choice:disabled { opacity: 0.5; cursor: default; }
</style>
