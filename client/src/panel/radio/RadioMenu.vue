<script setup lang="ts">
// A small menu of the radio, opened from a key (the ⋯ of a track, the version key, a detail page's ⋯): a sheet of
// paper next to the key, closed by a pick, a click elsewhere or Esc. It is placed on the page in fixed position so a
// scrolling list does not clip it.
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";

export interface RadioMenuItem {
  label: string;
  icon?: string;
  run: () => void;
  disabled?: boolean;
}

const props = defineProps<{ open: boolean; anchor: HTMLElement | null | undefined; items: readonly RadioMenuItem[]; label: string; title?: string }>();
const emit = defineEmits<{ close: [] }>();

const sheet = ref<HTMLElement>();
const place = ref({ left: 0, top: 0 });

function position() {
  const a = props.anchor?.getBoundingClientRect();
  const el = sheet.value;
  if (!a || !el) return;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = Math.max(8, Math.min(a.right - w, window.innerWidth - w - 8));
  const below = a.bottom + 4;
  const top = below + h > window.innerHeight - 8 ? Math.max(8, a.top - h - 4) : below;
  place.value = { left, top };
}

function onDown(e: PointerEvent) {
  const t = e.target as Node;
  if (sheet.value?.contains(t) || props.anchor?.contains(t)) return;
  emit("close");
}
function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  e.stopPropagation();
  emit("close");
  props.anchor?.focus();
}

watch(() => props.open, async (open) => {
  document.removeEventListener("pointerdown", onDown, true);
  window.removeEventListener("keydown", onKey, true);
  window.removeEventListener("resize", position);
  if (!open) return;
  await nextTick();
  position();
  sheet.value?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  document.addEventListener("pointerdown", onDown, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", position);
}, { immediate: true });
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDown, true);
  window.removeEventListener("keydown", onKey, true);
  window.removeEventListener("resize", position);
});

function pick(item: RadioMenuItem) {
  if (item.disabled) return;
  emit("close");
  item.run();
}
function onListKey(e: KeyboardEvent) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const keys = [...(sheet.value?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
  const at = keys.indexOf(document.activeElement as HTMLButtonElement);
  keys[(at + (e.key === "ArrowDown" ? 1 : keys.length - 1)) % keys.length]?.focus();
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open" ref="sheet" class="radio-menu" role="menu" :aria-label="label"
      :style="{ left: `${place.left}px`, top: `${place.top}px` }" @keydown="onListKey"
    >
      <p v-if="title" class="title">{{ title }}</p>
      <slot />
      <button
        v-for="item in items" :key="item.label" type="button" role="menuitem" class="item" :disabled="item.disabled"
        @click="pick(item)"
      >
        <Icon v-if="item.icon" :name="item.icon" :size="16" />
        <span>{{ item.label }}</span>
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.radio-menu {
  position: fixed; z-index: 60; min-width: 168px; max-width: 280px; padding: 6px;
  display: flex; flex-direction: column; gap: 2px;
  background: var(--surface); --paper: 1; color: var(--ink);
  border-radius: var(--radius-m);
  box-shadow: 0 10px 28px rgba(var(--shadow-rgb), 0.18), 0 2px 6px rgba(var(--shadow-rgb), 0.08);
}
:root[data-theme="circus"] .radio-menu {
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge), 0 10px 28px rgba(var(--c-900-rgb), 0.18), 0 2px 6px rgba(var(--c-900-rgb), 0.08);
}
.title { margin: 4px 8px 6px; font-size: 12px; font-weight: 700; color: var(--ink-3); }
.item {
  display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 0 10px;
  border: 0; border-radius: var(--radius-s); background: transparent; color: inherit;
  font: inherit; font-size: 13px; text-align: left; cursor: pointer;
}
.item:hover:not(:disabled), .item:focus-visible { background: var(--c-50); color: var(--coral-ink); outline: none; }
.item:disabled { opacity: 0.45; cursor: default; }
.item span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
