<script setup lang="ts">
// A single non-scrolling row of category chips for the home page: shows as many choices as fit the available width and
// folds the rest into a "more" menu key so no chip is clipped or scrolled sideways.
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { arrowSelect } from "../../ui/focus";
import Icon from "../../ui/Icon.vue";
import RadioMenu, { type RadioMenuItem } from "./RadioMenu.vue";

const GAP = 6;

const props = defineProps<{
  options: readonly { id: string; label: string }[];
  modelValue: string;
  label: string;
}>();
const emit = defineEmits<{ "update:modelValue": [id: string] }>();

const root = ref<HTMLElement>();
const group = ref<HTMLElement>();
const sizer = ref<HTMLElement>();
const moreBtn = ref<HTMLButtonElement>();
const menuOpen = ref(false);
const visibleCount = ref(props.options.length);

const visibleOptions = computed(() => props.options.slice(0, visibleCount.value));
const overflowOptions = computed(() => props.options.slice(visibleCount.value));
const selectedOverflow = computed(() => overflowOptions.value.find((o) => o.id === props.modelValue));
const overflowMenuItems = computed<RadioMenuItem[]>(() =>
  overflowOptions.value.map((o) => ({
    label: o.label,
    icon: o.id === props.modelValue ? "check" : undefined,
    run: () => emit("update:modelValue", o.id),
  })),
);

function measure() {
  const el = root.value;
  const box = sizer.value;
  if (!el || !box) return;
  const avail = el.clientWidth;
  if (avail <= 0) return;

  const chips = [...box.querySelectorAll<HTMLElement>("[data-sample]")];
  const moreSample = box.querySelector<HTMLElement>("[data-more]");
  const n = chips.length;
  if (!n) {
    visibleCount.value = 0;
    return;
  }

  let total = 0;
  for (let i = 0; i < n; i++) total += chips[i]!.offsetWidth + (i > 0 ? GAP : 0);
  if (total <= avail) {
    visibleCount.value = n;
    return;
  }

  const moreW = (moreSample?.offsetWidth ?? 68) + GAP;
  let used = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const next = used + (i > 0 ? GAP : 0) + chips[i]!.offsetWidth;
    if (next + moreW > avail) break;
    used = next;
    count++;
  }
  visibleCount.value = count;
}

let resizeObserver: ResizeObserver | undefined;
onMounted(() => {
  measure();
  if (!root.value) return;
  resizeObserver = new ResizeObserver(measure);
  resizeObserver.observe(root.value);
});
onActivated(() => void nextTick(measure));
onDeactivated(() => { menuOpen.value = false; });
watch(() => [props.options, props.modelValue], () => void nextTick(measure));
onBeforeUnmount(() => resizeObserver?.disconnect());
</script>

<template>
  <div ref="root" class="home-chips">
    <div v-if="visibleOptions.length" ref="group" class="row" role="radiogroup" :aria-label="label" @keydown="arrowSelect($event, group)">
      <button
        v-for="o in visibleOptions" :key="o.id" type="button" class="ui-chip" role="radio"
        :aria-checked="o.id === modelValue" :class="{ on: o.id === modelValue }"
        @click="emit('update:modelValue', o.id)"
      >{{ o.label }}</button>
    </div>
    <template v-if="overflowOptions.length">
      <button
        ref="moreBtn" type="button" class="ui-chip" :class="{ on: !!selectedOverflow }"
        aria-haspopup="menu" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen"
      >
        <span>{{ selectedOverflow ? selectedOverflow.label : "更多" }}</span>
        <Icon name="down" :size="14" />
      </button>
      <RadioMenu
        :open="menuOpen" :anchor="moreBtn" :items="overflowMenuItems"
        :label="label" @close="menuOpen = false"
      />
    </template>
    <div class="sizer-clip" aria-hidden="true">
      <div ref="sizer" class="sizer">
        <span v-for="o in options" :key="o.id" class="ui-chip" data-sample>{{ o.label }}</span>
        <span class="ui-chip" data-more>{{ selectedOverflow ? selectedOverflow.label : "更多" }}<Icon name="down" :size="14" /></span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.home-chips {
  position: relative; flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding-bottom: 2px;
}
.row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.sizer-clip {
  position: absolute; left: 0; top: 0; width: 0; height: 0; overflow: hidden; visibility: hidden; pointer-events: none;
}
.sizer { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
</style>
