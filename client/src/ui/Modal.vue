<script setup lang="ts">
import { nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import { inShownPage } from "../composables/usePageActive";
import { reducedMotion } from "../stores/theme";
import { takeFocus, trapTab } from "./focus";
import Icon from "./Icon.vue";

// `still` drops the sheet's slide for content that animates into place on its own.
// `title` names the dialog; `heading` also draws it in the header row, for callers without a heading of their own.
// `locked` leaves no way to close it: no close key, and the backdrop and Escape do nothing.
// `covered` hides the sheet while the `front` slot fills the face (a full-panel art viewer).
// `flush` lets the content start at the sheet's top edge, under the close key, with no padding of the sheet's own.
// `wider`: room for a year of days (the tap heatmap), wider than `wide`.
// `to`: where it is drawn, the panel's overlay unless another face has one of its own (the dou dizhu table's).
const props = withDefaults(defineProps<{
  title?: string; wide?: boolean; wider?: boolean; still?: boolean; heading?: boolean; locked?: boolean; covered?: boolean; flush?: boolean;
  /** The sheet is a tonal slot, a step of the ramp, for the white paper it holds (the Aulos look keeps it on the night). */
  well?: boolean;
  to?: string;
}>(), { to: ".panel-overlay" });
const emit = defineEmits<{ close: [] }>();

const sheet = ref<HTMLElement>();
let release: (() => void) | undefined;

/** Matches --dur-fast, the length of the closing animation below. */
const CLOSE_MS = 140;
const closing = ref(false);
let alive = true;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The backdrop, Escape and the close key play the closing animation before the caller unmounts the dialog. */
function close() {
  if (closing.value || props.locked) return;
  if (reducedMotion.value) {
    emit("close");
    return;
  }
  closing.value = true;
  timer = setTimeout(async () => {
    emit("close");
    await nextTick();
    // The caller kept it open (an update still downloading): show it again.
    if (alive) closing.value = false;
  }, CLOSE_MS);
}

// Opened under a page or a panel put away (minimized), whose overlay is out of the document then, it is drawn when they
// come back.
const placed = ref(inShownPage());
async function focusSheet() {
  await nextTick();
  if (alive && placed.value && !release) release = takeFocus(sheet.value);
}

function onKey(e: KeyboardEvent) {
  // A key taken by what is over it (a draw's reveal) is not for it.
  if (!placed.value || e.defaultPrevented) return;
  if (e.key === "Escape") close();
  else if (e.key === "Tab" && sheet.value) trapTab(sheet.value, e);
}
onMounted(() => {
  window.addEventListener("keydown", onKey);
  void focusSheet();
});
onActivated(() => {
  if (placed.value) return;
  placed.value = true;
  void focusSheet();
});
onBeforeUnmount(() => {
  alive = false;
  clearTimeout(timer);
  window.removeEventListener("keydown", onKey);
  release?.();
});
// Teleported content stays behind when its page turns away (a desk shortcut can do that). Put away with its overlay (the
// panel minimized), it goes along and stays open.
onDeactivated(() => {
  if (sheet.value?.isConnected) emit("close");
});
</script>

<template>
  <Teleport v-if="placed" defer :to="to">
    <div class="backdrop" :class="{ closing }" data-overlay @click.self="close">
      <slot name="behind" />
      <div ref="sheet" class="sheet ui-scroll" :class="{ wide, wider, still, covered, flush, well }" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1">
        <div class="sheet-head">
          <h3 v-if="heading && title" class="sheet-title">{{ title }}</h3>
          <button v-if="!locked" type="button" class="x ui-btn ghost" aria-label="关闭" @click="close"><Icon name="close" :size="16" /></button>
        </div>
        <div class="sheet-body">
          <slot />
        </div>
      </div>
      <slot name="front" />
    </div>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  box-sizing: border-box;
  overflow: hidden;
  background: rgba(var(--shadow-rgb), 0.4);
  animation: fade var(--dur-fast) var(--ease-out);
}
/* White paper with a quiet close key in its corner. */
.sheet {
  --field: var(--c-100);
  --field-shadow: none;
  position: relative;
  outline: none;
  width: min(400px, 100%);
  max-height: 100%;
  overflow: auto;
  box-sizing: border-box;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  border-radius: 20px;
  box-shadow: 0 2px 4px rgba(var(--shadow-rgb), 0.08), 0 24px 48px -20px rgba(var(--shadow-rgb), 0.45);
  animation: slide var(--dur-slow) var(--ease-out);
}
.sheet.wide {
  width: min(600px, 100%);
}
.sheet.wider {
  width: min(820px, 100%);
}
/* What it holds is paper of its own, so the sheet is not: a step of the ramp, as a slot is, and the Aulos sidebar's
   night in that look. The close key's wash goes a step further, to show on it. */
.sheet.well {
  --field: initial;
  --field-shadow: initial;
  background: var(--c-100);
  --paper: 1;
}
.sheet.well .x:hover:not(:disabled) {
  --key-top: var(--c-200);
  --key-bottom: var(--c-200);
}
:root[data-theme="aulos"] .sheet.well {
  background: linear-gradient(180deg, #1b1b1f, #111113 46%, #0d0d0f);
}
/* Circus paper sheets carry a double rose-gold hairline frame (two 1px lines, 2px apart, 6px inside the paper edge),
 * echoing the launch invitation; well sheets stay plain --c-100. */
:root[data-theme="circus"] .sheet:not(.well) {
  --frame-line: color-mix(in srgb, var(--rose-gold-edge) 76%, var(--surface));
  box-shadow:
    inset 0 0 0 6px var(--surface),
    inset 0 0 0 7px var(--frame-line),
    inset 0 0 0 9px var(--surface),
    inset 0 0 0 10px var(--frame-line),
    0 2px 4px rgba(var(--shadow-rgb), 0.08),
    0 24px 48px -20px rgba(var(--shadow-rgb), 0.45);
}
:root[data-theme="circus"] .sheet:not(.well):not(.flush) .sheet-head {
  padding-top: 4px;
  padding-right: 14px;
}
.sheet.still {
  animation: fade var(--dur-base) var(--ease-out);
}
.sheet.covered {
  opacity: 0;
  pointer-events: none;
}
/* Closing runs faster than opening and eases in, so the dialog leaves without a tail. */
.backdrop.closing {
  pointer-events: none;
  animation: fade-out var(--dur-fast) var(--ease-in) forwards;
}
.closing .sheet {
  animation: slide-out var(--dur-fast) var(--ease-in) forwards;
}
.closing .sheet.still {
  animation: fade-out var(--dur-fast) var(--ease-in) forwards;
}
/* The close key owns its own row, so no content can slide under it. */
.sheet-head {
  height: 48px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 10px 0 24px;
  box-sizing: border-box;
}
.sheet-title {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 18px/1.2 var(--font);
  color: var(--ink);
}
.x {
  flex: none;
  width: 32px;
  height: 32px;
  margin-left: auto;
  padding: 0;
}
.sheet-body {
  padding: 0 24px 24px;
}
.flush .sheet-head {
  position: absolute;
  right: 0;
  top: 0;
  z-index: 1;
  padding: 0 10px;
}
.flush .sheet-body {
  padding: 0;
}
@keyframes fade { from { opacity: 0; } }
@keyframes slide { from { opacity: 0; transform: translate(-22px, 16px); } }
@keyframes fade-out { to { opacity: 0; } }
@keyframes slide-out { to { opacity: 0; transform: translate(-10px, 8px) scale(0.98); } }
</style>
