<script setup lang="ts" generic="T extends string | boolean">
// A browse filter key and its menu. Member picks stay open for multiple selections.
import { computed, onDeactivated, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import RadioMenu from "./RadioMenu.vue";

const props = defineProps<{
  label: string;
  options: readonly { value: T; label?: string; count?: number }[];
  value?: T | null;
  multiple?: readonly T[];
  active: boolean;
  clearable?: boolean;
  grid?: boolean;
  numeric?: boolean;
}>();
const emit = defineEmits<{ pick: [value: T]; clear: [] }>();
const anchor = ref<HTMLButtonElement>();
const open = ref(false);
const caption = computed(() => {
  if (props.multiple) return props.multiple.join("、") || "全部";
  const item = props.options.find(option => option.value === props.value);
  return item?.label ?? item?.value;
});
const selected = (value: T) => props.multiple ? props.multiple.includes(value) : props.value === value;

function pick(value: T) {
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
      ref="anchor" type="button" class="ui-btn small" :class="{ on: active }"
      aria-haspopup="menu" :aria-expanded="open" :aria-pressed="active" @click="open = !open"
    >
      <span class="caption">{{ label }}<template v-if="caption"> · <span :class="{ num: numeric }">{{ caption }}</span></template></span>
      <Icon name="down" :size="14" />
    </button>
    <button
      v-if="clearable && active" type="button" class="ui-btn small ghost clear"
      :aria-label="'清除' + label" @click="emit('clear'); anchor?.focus()"
    ><Icon name="close" :size="14" /></button>
    <RadioMenu :open="open" :anchor="anchor" :items="[]" :label="label" @close="open = false">
      <div class="choices ui-scroll" :class="{ grid }">
        <button
          v-if="multiple" type="button" class="ui-btn ghost small" role="menuitemcheckbox"
          :class="{ on: !multiple.length }" :aria-checked="!multiple.length" @click="emit('clear')"
        >全部成员<Icon v-if="!multiple.length" name="check" :size="14" /></button>
        <button
          v-for="item in options" :key="String(item.value)" type="button" class="ui-btn ghost small"
          :class="{ on: selected(item.value) }" :role="multiple ? 'menuitemcheckbox' : 'menuitemradio'"
          :aria-checked="selected(item.value)" :disabled="clearable && item.count === 0 && !selected(item.value)"
          @click="pick(item.value)"
        >
          <span :class="{ num: numeric }">{{ item.label ?? item.value }}</span>
          <span v-if="item.count !== undefined" class="num count">{{ item.count.toLocaleString("zh-CN") }}</span>
          <Icon v-if="selected(item.value)" name="check" :size="14" />
        </button>
      </div>
    </RadioMenu>
  </span>
</template>

<style scoped>
.picker { display: inline-flex; align-items: center; gap: 2px; min-width: 0; }
.caption { overflow: hidden; text-overflow: ellipsis; }
.picker > .ui-btn { min-width: 0; }
.picker .clear { flex: none; width: 28px; padding: 0; }
.choices { display: grid; gap: 2px; max-height: 300px; overflow-y: auto; overflow-x: hidden; padding: 3px; }
.grid { grid-template-columns: repeat(2, minmax(0, 1fr)); width: 266px; box-sizing: border-box; }
.choices .ui-btn { min-width: 0; justify-content: flex-start; padding: 0 5px; gap: 4px; outline-offset: -2px; }
.choices .ui-btn > span:first-child { overflow: hidden; text-overflow: ellipsis; }
.choices .on { color: var(--coral-ink); }
.num { font-family: var(--font-latin); font-variant-numeric: tabular-nums; font-size: var(--fs-body); }
.count { margin-left: auto; color: var(--ink-3); }
@media (prefers-reduced-motion: reduce) {
  .ui-btn { transition: none; }
}
</style>
