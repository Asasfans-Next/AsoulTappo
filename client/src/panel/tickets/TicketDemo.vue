<script setup lang="ts">
// The first time the ticket folder is shown: three example tickets over its top, one after another, about 1.2 s each.
// A ticket being watched, its stub filling (陪看中); the same ticket earned, its stub torn along the holes and its
// number up (拿到); a missed one with the 补票 key (可补票). Any click or key skips it. Without motion the three stand
// side by side until a click or key. The parent remembers it was seen (settings.ticketsDemoSeen).
import { onBeforeUnmount, onMounted, ref } from "vue";
import FolderTicket from "./FolderTicket.vue";

const props = defineProps<{
  /** Date keys the example tickets carry: the earned one, then the one to make up for. */
  today: string;
  earlier: string;
  /** Minutes of a broadcast that earn its ticket. */
  minutes: number;
  calm: boolean;
}>();
const emit = defineEmits<{ done: [] }>();

const STEP_MS = 1200;
const CAPTIONS = ["陪看中", "拿到", "可补票"] as const;

const step = ref(0);
const watched = ref(props.calm ? props.minutes * 60 : 0);
const timers: ReturnType<typeof setTimeout>[] = [];
let counter: ReturnType<typeof setInterval> | undefined;
let over = false;

function finish(): void {
  if (over) return;
  over = true;
  emit("done");
}

/** The click that skips the demo goes no further: it should not also press what is under it. */
function swallow(e: Event): void {
  e.stopPropagation();
  e.preventDefault();
}
function onPointer(): void {
  window.addEventListener("click", swallow, { capture: true, once: true });
  // Not cleared on unmount: the demo is gone by the time the click comes.
  setTimeout(() => window.removeEventListener("click", swallow, true), 600);
  finish();
}
function onKey(): void {
  finish();
}

onMounted(() => {
  window.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("keydown", onKey, true);
  if (props.calm) return;
  const full = props.minutes * 60, started = performance.now();
  counter = setInterval(() => {
    const t = Math.min(1, (performance.now() - started) / 1000);
    watched.value = Math.round(t * props.minutes) * 60;
    if (t >= 1 || watched.value >= full) clearInterval(counter);
  }, 50);
  timers.push(setTimeout(() => (step.value = 1), STEP_MS));
  timers.push(setTimeout(() => (step.value = 2), STEP_MS * 2));
  timers.push(setTimeout(finish, STEP_MS * 3));
});
onBeforeUnmount(() => {
  window.removeEventListener("pointerdown", onPointer, true);
  window.removeEventListener("keydown", onKey, true);
  clearInterval(counter);
  for (const t of timers) clearTimeout(t);
});

const watching = { kind: "日常", names: "嘉然", title: "晚间日常", members: ["diana"] } as const;
const owed = { kind: "突击", names: "贝拉", title: "周末突击", members: ["bella"] } as const;
</script>

<template>
  <div class="demo" :class="{ calm }" aria-hidden="true">
    <template v-if="calm">
      <figure v-for="(caption, i) in CAPTIONS" :key="caption" class="slot">
        <FolderTicket
          v-if="i < 2" v-bind="watching" compact inert :state="i === 0 ? 'watching' : 'held'" :tear="i === 1"
          :date="today" :watched="watched" :no="1"
        />
        <FolderTicket v-else v-bind="owed" compact inert state="makeup" :date="earlier" />
        <figcaption>{{ caption }}</figcaption>
      </figure>
    </template>
    <figure v-else class="slot solo">
      <Transition name="swap" mode="out-in">
        <FolderTicket
          v-if="step < 2" key="earn" v-bind="watching" inert :state="step === 0 ? 'watching' : 'held'" :tear="step === 1"
          :date="today" :watched="watched" :no="1"
        />
        <FolderTicket v-else key="owe" v-bind="owed" inert state="makeup" :date="earlier" />
      </Transition>
      <Transition name="cap" mode="out-in">
        <figcaption :key="step">{{ CAPTIONS[step] }}</figcaption>
      </Transition>
    </figure>
  </div>
</template>

<style scoped>
.demo {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 0 4px;
  cursor: pointer;
}
.slot {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  margin: 0;
}
.slot.solo {
  flex: 0 1 340px;
}
figcaption {
  text-align: center;
  font: 800 var(--fs-strong)/1 var(--font);
  letter-spacing: 0.08em;
  color: var(--coral-ink);
}
.swap-enter-active,
.swap-leave-active {
  transition: opacity var(--dur-base) var(--ease-out), transform var(--dur-base) var(--ease-out);
}
.swap-enter-from {
  opacity: 0;
  transform: translateX(16px);
}
.swap-leave-to {
  opacity: 0;
  transform: translateX(-16px);
}
.cap-enter-active,
.cap-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out);
}
.cap-enter-from,
.cap-leave-to {
  opacity: 0;
}
</style>
