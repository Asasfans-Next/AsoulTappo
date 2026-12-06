<script setup lang="ts">
// The posters' page: with several posters open, a list of them with how far each is; with one, or one picked, its board
// (PosterBoard.vue) under its name and how many pieces are in. The keys that pull are on the bar (PosterConsole.vue).
import { computed, watch } from "vue";
import { assetUrl } from "../../asset";
import { decodeBits, getPoster, pieceCount } from "../../posters";
import { posterDone, posterState } from "../../stores/posters";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import PosterBoard from "./PosterBoard.vue";
import { boardStage, playing, posterBusy, showPoster, shown } from "./shop";

const props = defineProps<{ shelf: readonly string[]; posterId: string }>();
const emit = defineEmits<{ pick: [id: string] }>();

const poster = computed(() => getPoster(props.posterId));
const n = computed(() => (poster.value ? pieceCount(poster.value) : 0));
const here = computed(() => shown.id === props.posterId);
const have = computed(() => (here.value ? shown.have : 0));
const whole = computed(() => !!poster.value && n.value > 0 && have.value >= n.value);
watch(() => props.posterId, (id) => { if (id && shown.id !== id && !posterBusy.value) showPoster(id); }, { immediate: true });

/** The list: each poster with the pieces the save holds of it. */
const list = computed(() => props.shelf.flatMap((id) => {
  const p = getPoster(id);
  if (!p) return [];
  const total = pieceCount(p);
  const save = posterState.value?.[id];
  const got = save ? save.have ?? decodeBits(save.bits, total).reduce((a, b) => a + b, 0) : 0;
  return [{ id, name: p.name, thumb: assetUrl(p.thumb), got, total, done: posterDone(id) }];
}));
</script>

<template>
  <section class="poster-stage" :class="{ calm: reducedMotion }">
    <header class="title">
      <slot name="switch"><span class="ui-eyebrow">POSTER</span></slot>
      <div class="headline">
        <button v-if="poster && shelf.length > 1" type="button" class="ui-btn small back" :disabled="posterBusy" @click="emit('pick', '')">
          <Icon name="back" :size="13" />全部海报
        </button>
        <h3>{{ poster?.name ?? "海报拼图" }}</h3>
        <p v-if="poster" class="total" :class="{ whole }"><b>{{ have }}</b><i>/ {{ n }}</i></p>
      </div>
      <span v-if="poster" class="bar" aria-hidden="true"><i :style="{ width: `${n ? (have / n) * 100 : 0}%` }"></i></span>
    </header>

    <div v-if="poster" class="slot">
      <PosterBoard :key="poster.id" :poster-id="poster.id">
        <button
          v-if="playing" type="button" class="ui-btn small ghost skip" @click="boardStage?.skip()"
        >
          <Icon name="skip" :size="13" />跳过
        </button>
        <span v-else-if="whole" class="whole-tag"><Icon name="check" :size="13" />已拼满</span>
      </PosterBoard>
    </div>

    <ul v-else class="list">
      <li v-for="p in list" :key="p.id">
        <button type="button" class="pick" :disabled="posterBusy" @click="emit('pick', p.id)">
          <span class="thumb"><img :src="p.thumb" alt="" draggable="false" /></span>
          <span class="name">{{ p.name }}</span>
          <span class="count" :class="{ done: p.done }">
            <template v-if="p.done"><Icon name="check" :size="12" />已拼满</template>
            <template v-else><b>{{ p.got }}</b>/ {{ p.total }}</template>
          </span>
          <span class="bar" aria-hidden="true"><i :style="{ width: `${(p.got / p.total) * 100}%` }"></i></span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.poster-stage {
  /* The same padding as the other pools' pages, so switching between them moves nothing (PoolStage.vue). */
  position: relative;
  flex: 1 0 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 26px 12px 34px;
  box-sizing: border-box;
}
.title .ui-eyebrow {
  margin-bottom: 8px;
  font-size: 13px;
  letter-spacing: 0.22em;
}
.headline {
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-width: 0;
}
.headline .back {
  align-self: center;
}
h3 {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 clamp(30px, 4.2cqw, 40px)/1.08 var(--font);
  letter-spacing: 0.03em;
}
.total {
  margin: 0 0 0 auto;
  flex: none;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink-3);
}
.total b {
  margin-right: 4px;
  font-size: 28px;
  color: var(--coral-ink);
  font-variant-numeric: tabular-nums;
}
.title > .bar {
  display: block;
  margin-top: 8px;
}
.bar {
  height: 4px;
  border-radius: 2px;
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  overflow: hidden;
}
.bar > i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--c-400), var(--c-500));
  --paper: 0;
  transition: width var(--dur-base) var(--ease-out);
}
.calm .bar > i {
  transition: none;
}
.slot {
  position: relative;
  flex: 1 1 0;
  min-height: 240px;
}
.skip,
.whole-tag {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 2;
}
.whole-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border-radius: var(--radius-s);
  background: var(--surface);
  --paper: 1;
  color: var(--coral-ink);
  font: 800 var(--fs-label)/1 var(--font);
  box-shadow: var(--shadow-key);
}
.list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 16px;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}
.pick {
  width: 100%;
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: baseline;
  gap: 8px 10px;
  padding: 10px 10px 12px;
  border: 0;
  border-radius: var(--radius-l);
  background: var(--surface);
  --paper: 1;
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  box-shadow: var(--shadow-paper);
  transition: translate var(--dur-base) var(--ease-out), box-shadow var(--dur-base);
}
.pick:hover:not(:disabled) {
  translate: 0 -2px;
}
.pick:disabled {
  cursor: default;
}
.pick:focus-visible {
  outline: 2px solid var(--focus, var(--c-500));
  outline-offset: 2px;
}
.thumb {
  grid-column: 1 / 3;
  display: block;
  aspect-ratio: 16 / 9;
  border-radius: var(--radius-m);
  overflow: hidden;
  background: var(--c-100);
}
.thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 800 var(--fs-section)/1.2 var(--font);
}
.count {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--ink-3);
}
.count b {
  font-size: var(--fs-number);
  color: var(--coral-ink);
}
.count.done {
  font-family: var(--font);
  color: var(--coral-ink);
}
.pick .bar {
  grid-column: 1 / 3;
}
</style>
