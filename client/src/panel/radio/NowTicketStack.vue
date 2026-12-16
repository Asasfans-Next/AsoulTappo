<script setup lang="ts">
// The current performance's ticket on the now-playing sheet, with up to two ticket edges tucked behind it when the work
// has other versions. Clicking the ticket or its edges unfolds a compact list of version tickets to switch to; clicking
// again folds it back. The session link on the face jumps straight to the session detail.
import { computed, ref, watch } from "vue";
import { formatPerformanceMembers, hasUncertainMembers, isPerformanceAudioPlayable, type PerformanceDTO } from "../../fm/asfm";
import { sessionLabel, VERSION_TYPE_LABELS } from "../../radio/trackText";
import Icon from "../../ui/Icon.vue";
import RadioTicket from "./RadioTicket.vue";

const props = defineProps<{
  track: PerformanceDTO;
  versions: { state: "loading" | "error" | "ready"; items: PerformanceDTO[] };
  following: boolean;
}>();
const emit = defineEmits<{
  pick: [version: PerformanceDTO];
  retry: [];
  openSession: [id: string];
  openWork: [id: string];
}>();

const expanded = ref(false);
watch(() => props.track.id, () => { expanded.value = false; });

const totalVersions = computed(() => Math.max(props.track.workPerformanceCount ?? 0, props.versions.items.length, 1));
const hasOthers = computed(() => totalVersions.value > 1);
const stackLayers = computed(() => Math.min(2, Math.max(0, totalVersions.value - 1)));
const otherVersions = computed(() => props.versions.items
  .filter((version) => version.id !== props.track.id && isPerformanceAudioPlayable(version)));

function ticketTitle(perf: PerformanceDTO): string {
  if (perf.replayTitle) return sessionLabel(perf.replayTitle);
  return perf.sessionId ? "查看场次" : perf.title;
}

function toggle() {
  if (hasOthers.value) expanded.value = !expanded.value;
}

function choose(version: PerformanceDTO) {
  if (props.following || !isPerformanceAudioPlayable(version)) return;
  expanded.value = false;
  emit("pick", version);
}
</script>

<template>
  <section class="ticket-stack" aria-label="演唱信息">
    <div
      class="deck"
      :class="[`layers-${expanded ? 0 : stackLayers}`, { clickable: hasOthers }]"
      @click="toggle"
    >
      <span v-if="!expanded && stackLayers >= 2" class="edge edge-2" aria-hidden="true" />
      <span v-if="!expanded && stackLayers >= 1" class="edge edge-1" aria-hidden="true" />
      <RadioTicket
        class="front"
        :kind="VERSION_TYPE_LABELS[track.versionType]"
        :title="ticketTitle(track)"
        :sub="hasUncertainMembers(track) ? undefined : formatPerformanceMembers(track)"
        :date="track.date"
        :seed="expanded ? undefined : track.id"
      >
        <div class="face-foot">
          <button
            v-if="hasOthers"
            type="button"
            class="count-btn"
            :aria-expanded="expanded"
            @click.stop="toggle"
          >
            <span class="num">{{ totalVersions }}</span>
            <span>个版本</span>
            <Icon name="down" :size="12" class="caret" :class="{ flipped: expanded }" />
          </button>
          <span v-else class="count-static">
            <span class="num">1</span>
            <span>个版本</span>
          </span>
          <button
            v-if="track.sessionId"
            type="button"
            class="session-btn"
            @click.stop="emit('openSession', track.sessionId)"
          >
            场次<Icon name="forward" :size="12" />
          </button>
        </div>
      </RadioTicket>
    </div>

    <div v-if="expanded && hasOthers" class="drawer">
      <p v-if="versions.state === 'loading'" class="msg">加载中</p>
      <p v-else-if="versions.state === 'error'" class="msg err">
        <span>其他版本加载失败</span>
        <button type="button" class="ui-btn small" @click="emit('retry')">重试</button>
      </p>
      <template v-else>
        <ul v-if="otherVersions.length" class="list">
          <li v-for="version in otherVersions" :key="version.id">
            <button type="button" class="pick" :disabled="following" @click="choose(version)">
              <RadioTicket
                class="compact"
                :kind="VERSION_TYPE_LABELS[version.versionType]"
                :title="ticketTitle(version)"
                :sub="hasUncertainMembers(version) ? undefined : formatPerformanceMembers(version)"
                :date="version.date"
              />
            </button>
          </li>
        </ul>
        <p v-else class="msg">暂无其他可播版本</p>
      </template>
      <button type="button" class="ui-btn small ghost all-btn" @click="emit('openWork', track.workId)">
        <span>全部 <b class="num">{{ totalVersions }}</b> 个版本</span>
        <Icon name="forward" :size="12" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.ticket-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.deck {
  position: relative;
}
.deck.clickable {
  cursor: pointer;
}
.deck.layers-1 {
  padding-bottom: 7px;
}
.deck.layers-2 {
  padding-bottom: 13px;
}
.front {
  position: relative;
  z-index: 3;
}
.edge {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  border-radius: var(--radius-m);
  background: var(--surface);
  --paper: 1;
  box-shadow: 0 1px 1px rgba(var(--shadow-rgb), 0.1), 0 4px 8px rgba(var(--shadow-rgb), 0.08);
  transition: transform var(--dur-fast) var(--ease-out);
}
.deck.layers-1 .edge {
  bottom: 7px;
}
.deck.layers-2 .edge {
  bottom: 13px;
}
.edge-1 {
  z-index: 2;
  background: var(--c-50);
  transform: translateY(6px) scaleX(0.97) rotate(1.1deg);
}
.edge-2 {
  z-index: 1;
  background: var(--c-100);
  transform: translateY(12px) scaleX(0.94) rotate(-1.4deg);
}
/* Graphite under the graphite ticket on the dark looks (RadioTicket.vue), each a step darker. */
:root[data-theme="aulos"] .edge-1 {
  background: #29282E;
}
:root[data-theme="aulos"] .edge-2 {
  background: #222126;
}
/* Circus admission ticket edges tucked behind the front ticket: warm ivory with velvet stub and rose-gold hairline. */
:root[data-theme="circus"] .edge {
  box-shadow:
    inset 0 0 0 1px var(--rose-gold-edge),
    0 1px 1px rgba(var(--c-900-rgb), 0.14),
    0 4px 8px rgba(var(--c-900-rgb), 0.12);
}
:root[data-theme="circus"] .edge-1 {
  background:
    linear-gradient(to left, var(--velvet) 0 72px, transparent 72px),
    var(--surface);
}
:root[data-theme="circus"] .edge-2 {
  background:
    linear-gradient(to left, var(--c-900) 0 72px, transparent 72px),
    var(--c-100);
}
.deck.clickable:hover .edge-1 {
  transform: translateY(8px) scaleX(0.975) rotate(1.4deg);
}
.deck.clickable:hover .edge-2 {
  transform: translateY(15px) scaleX(0.945) rotate(-1.8deg);
}
.face-foot {
  width: 100%;
  margin-top: 2px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.count-btn,
.count-static {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: var(--fs-caption);
  font-weight: 700;
  color: var(--ink-3);
}
.count-btn {
  padding: 0;
  border: 0;
  background: none;
  font-family: var(--font);
  cursor: pointer;
}
.count-btn:hover {
  color: var(--ink);
}
.num {
  font-family: var(--font-latin);
  font-weight: 800;
  font-size: var(--fs-label);
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--coral-ink);
}
.caret {
  transition: transform var(--dur-fast) var(--ease-out);
}
.caret.flipped {
  transform: rotate(180deg);
}
.session-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 0;
  border: 0;
  background: none;
  font: 800 var(--fs-caption)/1 var(--font);
  color: var(--coral-ink);
  cursor: pointer;
}
.session-btn:hover {
  opacity: 0.8;
}
.drawer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border-radius: var(--radius-m);
  background: var(--c-100);
  --paper: 1;
}
.list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pick {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: translate var(--dur-fast) var(--ease-out);
}
.pick:hover:not(:disabled) {
  translate: 0 -2px;
}
.pick:disabled {
  opacity: 0.55;
  cursor: default;
}
.pick .compact {
  --stub-w: 62px;
  min-height: 62px;
}
.compact :deep(.face) {
  padding: 7px 10px;
  gap: 3px;
}
.compact :deep(.title) {
  -webkit-line-clamp: 1;
  line-clamp: 1;
  font-size: var(--fs-label);
}
.compact :deep(.stub) {
  padding: 6px 4px;
  gap: 2px;
}
.compact :deep(.day) {
  font-size: 18px;
}
.msg {
  margin: 0;
  padding: 4px 2px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fs-label);
  color: var(--ink-3);
}
.msg.err {
  color: var(--bad-ink);
}
.all-btn {
  align-self: flex-start;
  padding: 0 8px;
  gap: 4px;
}
.all-btn .num {
  font-size: var(--fs-body);
}
@media (prefers-reduced-motion: reduce) {
  .edge,
  .caret,
  .pick {
    transition: none;
  }
  .deck.clickable:hover .edge-1 {
    transform: translateY(6px) scaleX(0.97) rotate(1.1deg);
  }
  .deck.clickable:hover .edge-2 {
    transform: translateY(12px) scaleX(0.94) rotate(-1.4deg);
  }
  .pick:hover:not(:disabled) {
    translate: none;
  }
}
</style>
