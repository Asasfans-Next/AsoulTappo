<script setup lang="ts">
// The posters' side of the resonance page's bar: the chance the next pull brings a new piece and the pity's cells (or
// that every pull does for now), the shards, and the keys that pull one piece or ten. While pieces fly it shows the
// poster as far as they got.
import { computed, shallowRef, watch } from "vue";
import { formatCount, nextTapText, todayIncome } from "../../income";
import { chanceText, getPoster, pieceCount, posterOdds, pullsLeft } from "../../posters";
import { posterAlbum, posterConfig, posterDone, posterState } from "../../stores/posters";
import { online, shards, status } from "../../stores/player";
import Icon from "../../ui/Icon.vue";
import { pityCells, posterBusy, pullKeys, shown } from "./shop";

const props = defineProps<{ posterId: string }>();
const emit = defineEmits<{ pull: [n: 1 | 10]; rules: []; album: [] }>();

const poster = computed(() => getPoster(props.posterId));
const cfg = computed(() => posterConfig(props.posterId) ?? null);
const n = computed(() => (poster.value ? pieceCount(poster.value) : 0));
const here = computed(() => shown.id === props.posterId);
const have = computed(() => (here.value ? shown.have : 0));
const dry = computed(() => (here.value ? shown.dry : 0));
const done = computed(() => !!poster.value && (have.value >= n.value || (!posterBusy.value && posterDone(props.posterId))));
const odds = computed(() => (cfg.value && n.value ? posterOdds(n.value, have.value, dry.value, cfg.value) : null));
/** The last cell lit: the next pull is the pity's. */
const near = computed(() => !!cfg.value && dry.value >= cfg.value.pity);

/** The shards as they were before the pull while its pieces fly. */
const purse = shallowRef(shards.value);
watch([shards, posterBusy], () => { if (!posterBusy.value) purse.value = shards.value; }, { flush: "sync" });
const price = computed(() => cfg.value?.price ?? 0);
const short = computed(() => (price.value ? Math.max(0, price.value - purse.value) : 0));
const income = computed(() => todayIncome(status.value));
/** Pulls wait for the server's state of the poster: the board plays them from there. */
const loaded = computed(() => !!posterState.value?.[props.posterId] && here.value);
const ready = computed(() => !posterBusy.value && online.value && !!cfg.value && loaded.value && !done.value);
const canOnce = computed(() => ready.value && purse.value >= price.value);
/** Near the end the server asks for the shards of the most pulls the poster can still take, not of ten. */
const tenCost = computed(() => price.value * (cfg.value ? Math.max(1, pullsLeft(n.value, have.value, dry.value, cfg.value)) : 10));
const canTen = computed(() => ready.value && purse.value >= tenCost.value);

const setCells = (el: unknown) => { pityCells.value = (el as HTMLElement | null) ?? null; };
const setKeys = (el: unknown) => { pullKeys.value = (el as HTMLElement | null) ?? null; };
</script>

<template>
  <div class="poster-bar">
    <div class="gauges">
      <p v-if="done" class="whole"><Icon name="check" :size="14" />已拼满</p>
      <template v-else-if="odds && cfg">
        <div class="gauge chance">
          <span><Icon name="spark" :size="14" />新块概率<b>{{ chanceText(odds.chance) }}</b></span>
          <div class="ui-bar"><i :style="{ width: `${odds.chance * 100}%` }"></i></div>
        </div>
        <p v-if="odds.sure" class="whole"><Icon name="check" :size="14" />每抽必出新块</p>
        <div v-else class="gauge pity" :class="{ near }">
          <span>
            <Icon name="refresh" :size="14" />保底<em v-if="near" class="near-tag">即将</em><b>{{ odds.sureIn }}</b><i>抽内必出</i>
          </span>
          <div :ref="setCells" class="cells"><i v-for="k in cfg.pity" :key="k" :class="{ on: k <= dry }"></i></div>
        </div>
      </template>
    </div>

    <div class="supply">
      <p v-if="cfg && !done && short" class="today short" :title="income ? nextTapText(income) : undefined">
        <Icon name="shard" :size="13" />还差<b>{{ formatCount(short) }}</b>碎片
      </p>
      <p v-else-if="income" class="today" :title="nextTapText(income)">
        <Icon name="shard" :size="13" />今日已获得<b>{{ formatCount(income.today) }}</b>
      </p>
    </div>

    <div :ref="setKeys" class="keys">
      <button type="button" class="ui-btn large act once" :class="{ primary: canOnce && !canTen }" :disabled="!canOnce" @click="emit('pull', 1)">
        <span class="act-label">单抽</span>
        <small v-if="cfg" class="act-cost"><Icon name="shard" :size="11" />{{ formatCount(price) }}</small>
      </button>
      <button type="button" class="ui-btn act ten primary" :disabled="!canTen" @click="emit('pull', 10)">
        <span class="act-label">十连</span>
        <small v-if="cfg" class="act-cost"><Icon name="shard" :size="11" />{{ formatCount(price * 10) }}</small>
      </button>
      <span class="side-keys">
        <button type="button" class="ui-btn ghost small side-key" title="规则" aria-label="规则" :disabled="!cfg" @click="emit('rules')">
          <Icon name="info" :size="16" />
        </button>
        <button type="button" class="ui-btn ghost small side-key" title="图鉴" aria-label="图鉴" :disabled="posterBusy || !posterAlbum.length" @click="emit('album')">
          <Icon name="book" :size="16" />
        </button>
      </span>
    </div>
  </div>
</template>

<style scoped>
/* The measures of the resonance page's bar (ResonancePage.vue, photo/PhotoConsole.vue). */
.poster-bar {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 18px;
}
.gauges {
  flex: 0 1 190px;
  min-width: 0;
  min-height: 56px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
}
.gauge {
  --near-glow: rgba(var(--c-500-rgb), 0.65);
  min-width: 0;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-2);
}
.gauge span {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}
.gauge svg {
  align-self: center;
  color: var(--coral-ink);
}
.gauge b {
  margin-left: auto;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink);
}
.gauge span i {
  font: 700 var(--fs-caption)/1 var(--font);
  font-style: normal;
  color: var(--ink-3);
}
.gauge .ui-bar {
  height: 6px;
  margin-top: 4px;
}
.near-tag {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
  font: 800 10px/1.2 var(--font);
  font-style: normal;
}
.pity.near b {
  color: var(--coral-ink);
}
/* A cell a repeat in a row: what a repeat turned into is filled. */
.cells {
  display: flex;
  gap: 2px;
  margin-top: 5px;
}
.cells i {
  flex: 1 1 0;
  height: 7px;
  border-radius: 2px;
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  transition: background var(--dur-base), transform var(--dur-base) var(--ease-pop);
}
.cells i.on {
  background: var(--c-500);
  --paper: 0;
  transform: scaleY(1.15);
}
.pity.near .cells i.on {
  box-shadow: 0 0 6px var(--near-glow);
}
.whole {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  font-size: var(--fs-body);
  font-weight: 800;
  color: var(--coral-ink);
}
.supply {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.supply p {
  display: flex;
  align-items: baseline;
  gap: 4px;
  margin: 0;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-2);
  white-space: nowrap;
}
.supply .today svg {
  align-self: center;
  color: var(--coral-ink);
}
.supply .today b {
  margin-left: 2px;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink);
}
.supply .today.short,
.supply .today.short svg {
  color: var(--ink-3);
}
.supply .today.short b {
  color: var(--ink-2);
}
.keys {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 4px;
}
.act {
  flex-direction: column;
  gap: 3px;
}
.once {
  min-width: 112px;
}
/* The space bar of the row, as the resonance page's ten draws. */
.ten {
  height: 60px;
  min-width: clamp(144px, 20cqw, 214px);
  padding: 0 26px;
  font-size: 18px;
}
.ten:not(:disabled) {
  --key-lip-h: 4px;
}
.ten:not(:disabled):active {
  --key-y: 4px;
  --key-lip-h: 0px;
}
.ten:not(:disabled)::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.38);
  pointer-events: none;
}
.act-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.act-cost {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  letter-spacing: 0.04em;
  opacity: 0.78;
}
.once:not(.primary):not(:disabled) .act-cost svg {
  color: var(--c-500);
}
.act.primary:not(:disabled) .act-cost svg {
  color: var(--c-800);
  fill: rgba(255, 255, 255, 0.42);
}
:root[data-theme="circus"] .cells i.on {
  background: var(--velvet);
}
:root[data-theme="circus"] .once:not(.primary):not(:disabled) .act-cost svg {
  color: var(--c-700);
}
:root[data-theme="circus"] .act.primary:not(:disabled) .act-cost svg {
  color: var(--rose-gold-ink);
  fill: color-mix(in srgb, var(--rose-gold-ink) 35%, transparent);
}
.side-keys {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.side-key {
  width: 28px;
  padding: 0;
}
@container panel (max-width: 920px) {
  .poster-bar {
    gap: 14px;
  }
  .gauges {
    flex: 0 1 162px;
  }
  .ten {
    min-width: 148px;
    padding: 0 20px;
  }
  .once {
    min-width: 0;
    padding: 0 16px;
  }
}
@container panel (max-height: 600px) {
  .ten {
    height: 52px;
  }
  .side-keys {
    gap: 0;
  }
}
</style>
