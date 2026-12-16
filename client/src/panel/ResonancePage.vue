<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { usePageActive } from "../composables/usePageActive";
import { prime } from "../audio/sfx";
import { getCard, type ManifestCard, type Rarity } from "../manifest";
import { type Banner, economy } from "../stores/economy";
import { getCharacter } from "../characters";
import { type Item, RARITY_DESC, RARITY_LABEL } from "../items";
import { bannerBaseRates, bannerLeft, bannerRates, baseRates, featuredItems, heldItems, pityOpen, poolDone, poolOf, effectiveRates, poolNow, runningBanners } from "../resonance";
import { formatCount, nextTapText, todayIncome } from "../income";
import { collection, resonate, draws, shards, status, online, error, loadEconomy } from "../stores/player";
import { loadPhotocards, photoError, photoOn } from "../stores/photocards";
import { loadPosters, posterError, posterShelf, posterUnseen } from "../stores/posters";
import { reducedMotion } from "../stores/theme";
import { settings } from "../stores/settings";
import { ground as panelGround, holdPanel, openPanel, ui } from "../stores/ui";
import { panelQueue } from "../stores/guide";
import Icon from "../ui/Icon.vue";
import Modal from "../ui/Modal.vue";
import PoolStage from "./PoolStage.vue";
import BannerStage from "./BannerStage.vue";
import PoolTabs from "./PoolTabs.vue";
import RevealScene from "./RevealScene.vue";
import CardDetail from "./CardDetail.vue";
import SkinDetail from "./SkinDetail.vue";
import HistoryDialog from "./HistoryDialog.vue";
import PlateDetail from "./PlateDetail.vue";
import {
  albumSeries, breakOff, buyOnShelf, eventDir, eventIds, eventSide, leaveShop, markEventVisited, markShopSeen, photoBusy, photoOver, pickSeries, PHOTO_POOL, poster,
  posterSeries, resumeOnShelf, shelfIds, shopFresh, shopSeries, type EventSide,
} from "./photo/shop";
import { leavePosters, POSTER_POOL, posterBusy, pullOnBoard } from "./poster/shop";
import { getPoster } from "../posters";

import type { Plate } from "../pet/plates";

// The photocards' page and what opens over it, with their art: only where a server sells them.
const never = () => new Promise<never>(() => {});
const loadPhotoStage = () => (__STANDALONE__ ? never() : import("./photo/PhotoStage.vue"));
const loadPhotoBackdrop = () => (__STANDALONE__ ? never() : import("./photo/PhotoBackdrop.vue"));
const loadWarm = () => (__STANDALONE__ ? never() : import("./photo/warm"));
const PhotoStage = defineAsyncComponent(loadPhotoStage);
const PhotoConsole = defineAsyncComponent(() => (__STANDALONE__ ? never() : import("./photo/PhotoConsole.vue")));
const PhotoOverlays = defineAsyncComponent(() => (__STANDALONE__ ? never() : import("./photo/PhotoOverlays.vue")));
const PhotoBackdrop = defineAsyncComponent(loadPhotoBackdrop);
const SideSwitch = defineAsyncComponent(() => (__STANDALONE__ ? never() : import("./photo/SideSwitch.vue")));
const EventPicker = defineAsyncComponent(() => (__STANDALONE__ ? never() : import("./photo/EventPicker.vue")));
// The posters' page and its dialog: only where a server has posters.
const loadPosterStage = () => (__STANDALONE__ ? never() : import("./poster/PosterStage.vue"));
const PosterStage = defineAsyncComponent(loadPosterStage);
const PosterConsole = defineAsyncComponent(() => (__STANDALONE__ ? never() : import("./poster/PosterConsole.vue")));
const PosterRules = defineAsyncComponent(() => (__STANDALONE__ ? never() : import("./poster/PosterRules.vue")));

const pool = computed(() => poolOf(heldItems()));
// The pools: the standing one, and the limited ones the server runs now. A minute's tick opens and closes them and
// counts their time down, on the clock the new skins' spotlight reads too (stores/spotlight.ts).
const now = poolNow;
const pageActive = usePageActive();
let clock: number | undefined;
function stopClock() {
  if (clock !== undefined) {
    window.clearInterval(clock);
    clock = undefined;
  }
}
watch(pageActive, (active) => {
  stopClock();
  if (!active) return;
  now.value = Date.now();
  clock = window.setInterval(() => { now.value = Date.now(); }, 30_000);
}, { immediate: true });
onBeforeUnmount(stopClock);
const expired = computed(() => economy.value?.resonance.banners
  ?.filter((b) => b.end * 1000 <= now.value).map((b) => b.id).join(",") ?? "");
watch(() => pageActive.value && online.value && expired.value, (ids) => {
  if (ids) void loadEconomy();
}, { immediate: true });
const banners = computed(() => runningBanners(now.value));
/** The posters open now. */
const posterIds = computed(() => posterShelf(now.value).map((c) => c.id));
const postersOn = computed(() => posterIds.value.length > 0);
/** The series a poster is the signed poster of: that of its signatures. */
const seriesOfPoster = (id: string) => getPoster(id)?.signs[0]?.series ?? id;
watch(posterIds, (ids) => { posterSeries.value = ids.map(seriesOfPoster); }, { immediate: true });
/** The official photocards' page (官周): an event's box of photocards, or its signed poster. */
const eventsOn = computed(() => photoOn.value || postersOn.value);
// The posters had a pool of their own once: picking it is picking the events' posters.
watch(() => ui.pool, (id) => {
  if (id !== POSTER_POOL) return;
  eventSide.value = "poster";
  ui.pool = PHOTO_POOL;
}, { immediate: true });
/** The pool on show: the one picked, else a running limited pool, else the standing pool. */
const poolId = computed(() => (ui.pool === PHOTO_POOL && !eventsOn.value ? null : ui.pool) ?? banners.value[0]?.id ?? "");
const official = computed(() => eventsOn.value && poolId.value === PHOTO_POOL);
/** The event on show, and its poster ("" without one). */
const event = computed(() => shopSeries.value);
const posterId = computed(() => posterIds.value.find((id) => seriesOfPoster(id) === event.value) ?? "");
const hasBox = computed(() => photoOn.value && shelfIds.value.includes(event.value));
/** The side on show: the one picked where the event has both. */
const side = computed<EventSide>(() => (!hasBox.value ? "poster" : !posterId.value ? "box" : eventSide.value));
/** The photocards' page is on show. */
const photos = computed(() => official.value && side.value === "box");
/** The event's poster is on show. */
const posters = computed(() => official.value && side.value === "poster" && !!posterId.value);

/** Which way the pages go when they switch: across, to the poster after the box (1) or back (-1), or up for another pool
 *  (0). */
const slide = ref<-1 | 0 | 1>(0);
function pickSide(to: EventSide) {
  if (photoBusy.value || posterBusy.value) return;
  slide.value = to === "poster" ? 1 : -1;
  eventSide.value = to;
}
watch(() => ui.pool, () => { slide.value = 0; });
watch(event, () => { slide.value = eventDir.value; });
/** Every event, picked from by the title (EventPicker.vue). */
const eventsOpen = ref(false);
const posterOf = computed(() => Object.fromEntries(posterIds.value.map((id) => [seriesOfPoster(id), id])));
watch(official, (on) => { if (!on) eventsOpen.value = false; });
const posterRules = ref(false);
const photosSeen = ref(false);
watch(official, (on) => { if (on) photosSeen.value = true; }, { immediate: true });
const banner = computed(() => banners.value.find((b) => b.id === poolId.value) ?? null);
const pools = computed(() => [
  { id: "", name: "常驻共鸣" },
  ...(eventsOn.value ? [{ id: PHOTO_POOL, name: "官周", fresh: shopFresh.value }] : []),
  ...banners.value.map((b) => ({ id: b.id, name: b.name, left: bannerLeft(b, now.value), signal: signalPool(b) })),
]);
/** A pool of a series with a stage video (Aulos'): its key is haunted by the series' signal (PoolTabs.vue). */
function signalPool(b: Banner): boolean {
  return featuredItems(b).some((it) => it.kind === "character" && !!getCharacter(it.ref)?.stage);
}
// A picked pool that ended while it was on show hands the page back to the default.
watch(banner, (b) => {
  if (!b && ui.pool && ui.pool !== PHOTO_POOL && economy.value) ui.pool = null;
});
// Their page is fetched while another pool is on show, so switching to it waits for nothing.
watch(() => eventsOn.value && pageActive.value, (on) => {
  if (!on) return;
  void loadPhotoStage();
  void loadPhotoBackdrop();
}, { immediate: true });
function near(id: string) {
  if (id === PHOTO_POOL) void loadWarm().then((m) => m.warmShelf());
}
watch(() => official.value && pageActive.value && online.value, (on) => {
  if (on) void loadPhotocards();
}, { immediate: true });
watch(() => photos.value && pageActive.value && shelfIds.value.join(), (ids) => { if (ids) markShopSeen(); }, { immediate: true });
watch(photos, (on) => { if (!on) leaveShop(); });
// An event on show was seen: the key to every event marks those never on show (EventsKey.vue).
watch(() => official.value && pageActive.value && event.value, (id) => { if (id) markEventVisited(id); }, { immediate: true });
watch(() => official.value && postersOn.value && pageActive.value && online.value, (on) => {
  if (on) void loadPosters();
}, { immediate: true });
// Posters open by this clock that the loaded state lacks: loaded again once for each set of them, on any tab (the
// events' tab shows only once a poster or a box is open).
watch(() => pageActive.value && online.value && posterUnseen(now.value).join(), (ids) => {
  if (ids) void loadPosters();
}, { immediate: true });
watch(posters, (on) => {
  if (on) void loadPosterStage();
  else {
    leavePosters();
    posterRules.value = false;
  }
}, { immediate: true });
onDeactivated(breakOff);
onDeactivated(leavePosters);
onBeforeUnmount(leaveShop);
const featuredLeft = computed(() => !!banner.value?.items.some((id) => !collection.owned[id]));
/** The shared tiers whose next draw in the pool on show gives a featured item. */
const guaranteed = computed(() => (banner.value && status.value?.resonance.banners?.[banner.value.id]?.guaranteed) || []);
const rates = computed(() => banner.value
  ? bannerRates(banner.value, pool.value, collection.owned, guaranteed.value)
  : { featured: 0, tiers: effectiveRates(pool.value, collection.owned), shared: [] });
const base = computed(() => (banner.value ? bannerBaseRates(banner.value) : baseRates()));
// Everything this pool's odds can reach is owned, the holo versions the server deals included.
const standingDone = computed(() => poolDone(pool.value, collection.owned, base.value));
const complete = computed(() => !!economy.value && standingDone.value && !featuredLeft.value);
/** What a limited pool's featured items are called: skins when they all are. */
const featuredWord = computed(() =>
  (banner.value && featuredItems(banner.value).every((i) => i.kind === "character") ? "本期皮肤" : "本期限定"));
// Decode the draw sounds while the page sits idle, so the first draw is not silent.
onMounted(prime);
const revealing = ref(false);
const pending = ref(0);
/** The pool the draws in progress are from: switching pools waits for them. */
let drawing = "";
/** Size of the last request, offered again from the result board. */
const last = ref(0);
const again = computed(() =>
  (last.value === 1 || last.value === 10) && online.value && !complete.value && draws.value >= last.value &&
  (!drawing || banners.value.some((b) => b.id === drawing)) ? last.value : 0);
const probabilities = ref(false);
const history = ref(false);
const detail = ref<ManifestCard | null>(null);
const skin = ref<Item | null>(null);
const plate = ref<Plate | null>(null);
/** The table's rows: the tiers this pool gives odds. */
const tiers = computed<Rarity[]>(() => RARITY_DESC.filter((r) => base.value[r] > 0));
/** Prices and odds from the server; the keys and the table wait for them. */
const res = computed(() => economy.value?.resonance ?? null);
const cost = computed(() => res.value?.cost ?? 0);
const income = computed(() => todayIncome(status.value));
const canOnce = computed(() => !revealing.value && online.value && !!res.value && !complete.value && draws.value >= 1);
const canTen = computed(() => !revealing.value && online.value && !!res.value && !complete.value && draws.value >= 10);
const onceShort = computed(() => (res.value && cost.value > shards.value ? cost.value - shards.value : 0));
const tenShort = computed(() => (res.value && cost.value * 10 > shards.value ? cost.value * 10 - shards.value : 0));
/** A gauge shows while its pity can still bring something new from the pool on show (featured items included). */
const missingTier = (r: "legendary" | "skin") => pityOpen(r, pool.value, collection.owned, banner.value);
function inspect(item: Item) {
  if (item.kind === "card") detail.value = getCard(item.ref) ?? null;
  else skin.value = item;
}
/** The photocards' album in the dex. */
function openAlbum(kind: string) {
  albumSeries.value = shopSeries.value;
  ui.dexFilter = `photo:${kind}`;
  openPanel("dex");
}
/** The posters in the dex. */
function openPosterAlbum() {
  ui.dexFilter = "poster";
  openPanel("dex");
}
function pullPosters(n: 1 | 10) {
  if (posterId.value) void pullOnBoard(posterId.value, n);
}
/** Past this share of the hard pity the gauge glows with anticipation. */
const PITY_NEAR = 90;
/** The gauges of the bar: a limited pool's own promise first, then the save's two; the bar has room for two. */
const gauges = computed(() => {
  const out: { id: string; label: string; icon: string; count: number; hard: number | null }[] = [];
  const b = banner.value;
  if (b?.pity && featuredLeft.value) {
    out.push({ id: "featured", label: featuredWord.value, icon: "spark", count: status.value?.resonance.banners?.[b.id]?.pity ?? 0, hard: b.pity });
  }
  for (const r of ["legendary", "skin"] as const) {
    if (missingTier(r)) {
      // The pity's skin is a featured one for certain: the gauge says so in its label.
      const sure = r === "skin" && guaranteed.value.includes(r);
      out.push({ id: r, label: r === "legendary" ? "大隐藏" : sure ? featuredWord.value : "皮肤",
        icon: r === "legendary" ? "crown" : sure ? "spark" : "shirt",
        count: status.value?.resonance.pity[r] ?? 0, hard: res.value?.pity[r] ?? null });
    }
  }
  return out.slice(0, 2).map((g) => ({
    ...g,
    percent: g.hard ? Math.min(100, g.count / g.hard * 100) : 0,
    left: g.hard ? Math.max(0, g.hard - g.count) : null,
  }));
});
/** Post-reveal keyboard guard so holding or mashing Space/Enter to close RevealScene never misfires a new draw. */
let revealClosedAt = 0;
function guardDrawKey(e: KeyboardEvent) {
  if (e.repeat || ((e.key === " " || e.key === "Enter") && performance.now() - revealClosedAt < 450)) {
    e.preventDefault();
  }
}
function guardDrawKeyUp(e: KeyboardEvent) {
  if (e.key === " " && performance.now() - revealClosedAt < 450) e.preventDefault();
}
function onRevealClose() {
  revealClosedAt = performance.now();
  revealing.value = false;
}
// The guide's cards on the desk wait for the reveal (stores/guide.ts).
// Closing the panel meanwhile keeps the page, so the draw's reveal or the box is there again on reopening (PanelApp.vue).
watch(() => revealing.value || photoBusy.value || posterBusy.value, (up) => {
  panelQueue.reveal = up;
  holdPanel("draw", up);
});
onBeforeUnmount(() => {
  panelQueue.reveal = false;
  holdPanel("draw", false);
});
function draw(count: number) {
  if (revealing.value || !online.value || complete.value || draws.value < count) return;
  pending.value = count;
  last.value = count;
  drawing = banner.value?.id ?? "";
  revealing.value = true;
}
function drawAgain() {
  pending.value = last.value;
}
async function nextBatch() {
  const result = await resonate(Math.min(pending.value, 100), drawing || undefined);
  pending.value = result ? Math.max(0, pending.value - result.length) : 0;
  return result;
}
</script>

<template>
  <div class="resonance-page ui-scroll" :class="{ calm: reducedMotion, poster: (official && poster) || panelGround.whole, inactive: !pageActive }">
    <PhotoBackdrop v-if="photosSeen" :on="official" :opens="photos" />
    <p v-if="photos ? photoError && !photoOver : posters ? posterError : error" class="ui-error" role="alert">
      {{ photos ? photoError : posters ? posterError : error }}
    </p>
    <div class="pools" :style="{ '--slide-x': `${slide * 24}px`, '--slide-y': slide ? '0px' : '8px' }">
    <Transition name="pool" mode="out-in" :css="!reducedMotion">
      <PhotoStage
        v-if="photos" key="photocards" :series="shopSeries" :busy="photoBusy" :paused="!!photoOver || eventsOpen"
        :events="eventIds.length" @inspect="photoOver = { ...$event, kind: 'card' }" @album="openAlbum" @events="eventsOpen = true"
      >
        <template #switch="{ ground }">
          <PoolTabs :model-value="poolId" :pools="pools" :ground="ground" :disabled="photoBusy" @update:model-value="ui.pool = $event" />
        </template>
        <template v-if="hasBox && posterId" #side="{ ground }">
          <SideSwitch :side="side" :on-poster="ground === 'poster'" :disabled="photoBusy || posterBusy" @pick="pickSide" />
        </template>
      </PhotoStage>
      <PosterStage
        v-else-if="posters" key="posters" :series="event" :poster-id="posterId" :events="eventIds.length" @events="eventsOpen = true"
      >
        <template #switch="{ ground }">
          <PoolTabs :model-value="poolId" :pools="pools" :ground="ground" :disabled="posterBusy" @update:model-value="ui.pool = $event" @near="near" />
        </template>
        <template v-if="hasBox && posterId" #side="{ ground }">
          <SideSwitch :side="side" :on-poster="ground === 'poster'" :disabled="photoBusy || posterBusy" @pick="pickSide" />
        </template>
      </PosterStage>
      <BannerStage
        v-else-if="banner" :key="banner.id" :banner="banner" :left="bannerLeft(banner, now)" :busy="revealing"
        :paused="probabilities || history || !!detail || !!skin || !!plate" @inspect="inspect" @plate="plate = $event"
      >
        <template #switch="{ ground }">
          <PoolTabs :model-value="poolId" :pools="pools" :ground="ground" :disabled="revealing" @update:model-value="ui.pool = $event" @near="near" />
        </template>
      </BannerStage>
      <PoolStage v-else :busy="revealing" :paused="probabilities || history || !!detail || !!skin || !!plate" @inspect="inspect" @plate="plate = $event">
        <template v-if="pools.length > 1" #switch><PoolTabs :model-value="poolId" :pools="pools" :disabled="revealing" @update:model-value="ui.pool = $event" @near="near" /></template>
      </PoolStage>
    </Transition>
    </div>
    <footer
      class="console"
      :class="{
        'state-empty': !complete && draws < 1, 'state-once': !complete && draws >= 1 && draws < 10, 'state-ten': !complete && draws >= 10,
        night: panelGround.aulos && !photos && !posters,
      }"
      :inert="(official && !!poster) || panelGround.whole"
    >
      <PhotoConsole
        v-if="photos" :series="shopSeries" :busy="photoBusy" :now="now" @buy="buyOnShelf" @resume="resumeOnShelf"
        @swap="photoOver = { kind: 'swap' }" @odds="photoOver = { kind: 'odds' }" @album="openAlbum('all')"
      />
      <PosterConsole v-else-if="posters" :poster-id="posterId" @pull="pullPosters" @rules="posterRules = true" @album="openPosterAlbum" />
      <template v-else>
      <div class="pities">
        <div
          v-for="g in gauges" :key="g.id" class="pity" :class="[g.id, { near: g.percent >= PITY_NEAR }]"
          :title="g.left !== null ? `剩余 ${g.left} 次保底` : undefined"
        >
          <span>
            <Icon :name="g.icon" :size="14" />
            {{ g.label }}
            <em v-if="g.percent >= PITY_NEAR" class="near-tag">即将</em>
            <b>{{ g.count }}</b><i>/ {{ g.hard ?? '—' }}</i>
          </span>
          <div class="ui-bar"><i :style="{ width: `${g.percent}%` }"></i></div>
        </div>
      </div>
      <div class="supply">
        <p class="draws-line">
          <span>可共鸣</span>
          <b :class="{ empty: draws < 1, abundant: draws >= 10 }">{{ draws }}</b>
          <span>次</span>
          <em v-if="!complete && res && draws < 1" class="short-pill">碎片不足</em>
          <i v-if="!complete && res && draws >= 1 && draws < 10 && tenShort > 0" class="ten-gap">· 差 {{ formatCount(tenShort) }} 满十次</i>
        </p>
        <p v-if="!complete && res && draws < 1 && onceShort > 0" class="today short" :title="income ? nextTapText(income) : undefined">
          <Icon name="shard" :size="13" />还差<b>{{ formatCount(onceShort) }}</b>碎片
        </p>
        <p v-else-if="income" class="today" :title="nextTapText(income)">
          <Icon name="shard" :size="13" />今日已获得<b>{{ formatCount(income.today) }}</b>
        </p>
      </div>
      <b v-if="complete" class="done">已集齐</b>
      <div class="keys">
        <button
          v-if="(panelGround.aulos || panelGround.circus) && !photos && !posters" type="button" class="ui-btn stage-mute" title="静音" aria-label="静音"
          :aria-pressed="settings.stageMuted" @click="settings.stageMuted = !settings.stageMuted"
        >
          <Icon :name="settings.stageMuted ? 'mute' : 'sound'" :size="18" />
        </button>
        <button
          type="button" class="ui-btn large act once"
          :class="{ primary: canOnce && !canTen, pulse: canOnce && !canTen && !reducedMotion && pageActive }"
          :disabled="!canOnce"
          @keydown="guardDrawKey" @keyup="guardDrawKeyUp" @click="draw(1)"
        >
          <span class="act-label">共鸣一次</span>
          <small class="act-cost"><Icon name="shard" :size="11" />{{ cost }}</small>
        </button>
        <button
          type="button" class="ui-btn act ten primary" :class="{ pulse: canTen && !reducedMotion && pageActive }"
          :disabled="!canTen"
          @keydown="guardDrawKey" @keyup="guardDrawKeyUp" @click="draw(10)"
        >
          <span class="act-label">共鸣十次</span>
          <small class="act-cost"><Icon name="shard" :size="11" />{{ cost * 10 }}</small>
        </button>
        <span class="side-keys">
          <button type="button" class="ui-btn ghost small side-key" title="概率说明" aria-label="概率说明" @click="probabilities = true">
            <Icon name="info" :size="16" />
          </button>
          <button type="button" class="ui-btn ghost small side-key" title="共鸣记录" aria-label="共鸣记录" :disabled="!online" @click="history = true">
            <Icon name="clock" :size="16" />
          </button>
        </span>
      </div>
      </template>
    </footer>
    <Modal v-if="probabilities" :title="banner ? `${banner.name}概率` : '共鸣概率'" heading @close="probabilities = false">
      <table v-if="res" class="rates"><thead><tr><th>档位</th><th>基础概率</th><th>当前概率</th><th>保底</th></tr></thead><tbody>
        <tr v-if="banner?.rate" class="featured-row" :class="{ zero: rates.featured === 0 }">
          <td><span class="tier-cell"><i class="swatch" aria-hidden="true"></i>{{ featuredWord }}</span></td>
          <td class="num">{{ banner.rate }}%</td>
          <td class="num cur">{{ rates.featured }}%</td>
          <td class="pity-col"><span v-if="banner.pity" class="pity-pill">{{ banner.pity }} 次</span><template v-else>—</template></td>
        </tr>
        <tr v-for="r in tiers" :key="r" :class="[r, { zero: rates.tiers[r] === 0 && base[r] > 0, boosted: rates.tiers[r] > base[r] }]">
          <td><span class="tier-cell"><i class="swatch" aria-hidden="true"></i>{{ RARITY_LABEL[r] }}</span></td>
          <td class="num">{{ base[r] }}%</td>
          <td class="num cur">{{ rates.tiers[r] }}%</td>
          <td class="pity-col"><span v-if="r === 'legendary' || r === 'skin'" class="pity-pill">{{ res.pity[r] }} 次</span><template v-else>—</template></td>
        </tr>
        <tr v-for="{ rarity, rate } in rates.shared" :key="`shared-${rarity}`" class="featured-row" :class="{ boosted: rate > banner!.share! }">
          <td>
            <span class="tier-cell"><i class="swatch" aria-hidden="true"></i><span class="tier-name">{{ featuredWord }}<small class="tier-when">抽到{{ RARITY_LABEL[rarity] }}时</small></span></span>
          </td>
          <td class="num">{{ banner!.share }}%</td>
          <td class="num cur">{{ rate }}%</td>
          <td class="pity-col">
            <span v-if="guaranteed.includes(rarity)" class="pity-pill">大保底</span>
            <span v-else-if="banner!.pity" class="pity-pill">{{ banner!.pity }} 次</span>
            <template v-else>—</template>
          </td>
        </tr>
        <tr v-if="res.holoChance" class="holo-row">
          <td><span class="tier-cell"><i class="swatch" aria-hidden="true"></i>镭射款</span></td>
          <td colspan="2" class="holo-odds">抽到对应卡片时 <b>{{ +res.holoChance.toFixed(2) }}%</b></td>
          <td class="pity-col">—</td>
        </tr>
      </tbody></table>
      <p v-else class="rates-wait" role="status">连接服务器后显示</p>
      <p v-if="banner && res" class="rates-note">卡池结束后，{{ featuredWord }}进入常驻共鸣。</p>
    </Modal>
    <PhotoOverlays v-if="photos" />
    <PosterRules v-if="posters && posterRules && posterId" :poster-id="posterId" @close="posterRules = false" />
    <EventPicker
      v-if="official && eventsOpen" :events="eventIds" :current="event" :boxes="shelfIds" :posters="posterOf"
      @pick="pickSeries" @close="eventsOpen = false"
    />
    <HistoryDialog v-if="history" @close="history = false" />
    <CardDetail v-if="detail" :card="detail" preview @close="detail = null" />
    <SkinDetail v-if="skin" :name="skin.ref" @close="skin = null" />
    <PlateDetail v-if="plate" :plate="plate" @close="plate = null" />
    <RevealScene v-if="revealing" :load="nextBatch" :remaining="pending" :again="again" @again="drawAgain" @close="onRevealClose" />
  </div>
</template>

<style scoped>
/* The page is the stage; the action bar is a sheet of paper fixed to its bottom edge. */
.resonance-page {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}
.resonance-page > .ui-error {
  margin: 10px 20px 0 16px;
}
/* The pages of the pools. */
.pools {
  position: relative;
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
}
.console {
  position: sticky;
  bottom: 0;
  z-index: 2;
  flex: none;
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 12px 16px 13px 24px;
  border-radius: 20px 20px 0 0;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 -10px 28px -18px rgba(var(--shadow-rgb), 0.38), 0 -1px 2px rgba(var(--shadow-rgb), 0.05);
}
/* On the Aulos pool the bar is the stage's night too: graphite lettered in silver, its gauges in the title's fire, the
 * single draw a key of faint light over the dark (as the keys on a key visual, .ui-tab.on-poster), the ten in coral. */
.console.night {
  --ink: #ececef;
  --ink-2: #b9b8c0;
  --ink-3: #8b8a93;
  --c-100: rgb(255 255 255 / 0.08);
  --c-200: rgb(255 255 255 / 0.12);
  --c-700: #ffb27a;
  background: linear-gradient(180deg, #19191c, #0f0f11);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.07), 0 -10px 28px -18px rgb(0 0 0 / 0.8);
  color: var(--ink);
}
.console.night .ui-bar > i {
  background: linear-gradient(90deg, #ff7a2a, #ffb05e);
}
.console.night .pity.featured {
  --near-glow: rgb(255 150 70 / 0.7);
}
/* The hidden card's 即将 keeps its pale gold label, so it keeps the paper's ink (--ink is silver here). */
.console.night .pity.legendary .near-tag {
  color: #3a222b;
}
.console.night .pity.featured svg {
  color: #ffb27a;
}
.console.night .pity.featured .ui-bar > i {
  background: linear-gradient(90deg, #ff7a2a, #ffd08a);
}
.console.night .once:not(.primary):not(:disabled) {
  --key-top: rgb(255 255 255 / 0.16);
  --key-bottom: rgb(255 255 255 / 0.07);
  --key-lip: rgb(0 0 0 / 0.6);
  color: #fff;
}
.console.night .once:not(.primary):hover:not(:disabled) {
  --key-top: rgb(255 255 255 / 0.22);
  --key-bottom: rgb(255 255 255 / 0.1);
}
.console.night .once:not(.primary):not(:disabled) .act-cost svg {
  color: #ffb27a;
}
/* The stage video's sound: a square key of the bar's dark glass; muted, it is latched down, its speaker struck through. */
.console .stage-mute {
  width: 36px;
  padding: 0;
}
/* On the Aulos night it is the bar's glass; on the 好戏开场 pool's paper an ordinary key. */
.console.night .stage-mute {
  color: #fff;
}
.console.night .stage-mute:not([aria-pressed="true"]):not(:disabled) {
  --key-top: rgb(255 255 255 / 0.16);
  --key-bottom: rgb(255 255 255 / 0.07);
  --key-lip: rgb(0 0 0 / 0.6);
}
.console.night .stage-mute:not([aria-pressed="true"]):hover:not(:disabled) {
  --key-top: rgb(255 255 255 / 0.22);
  --key-bottom: rgb(255 255 255 / 0.1);
}
.console .stage-mute[aria-pressed="true"] {
  color: var(--ink-3);
}
/* The coral keys keep the page's own dark lettering (--ink in tokens.css), which the bar's silver stands in for; out
 * of reach a key is the bar's dark glass lettered in its dim silver, as every disabled key. */
.console.night .act.primary:not(:disabled) {
  color: #3a222b;
}
/* Out of the way of the picture the page lies on, while that is seen by itself. */
.console {
  transition: transform 620ms var(--ease-out) 300ms, opacity 420ms var(--ease-out) 300ms;
}
.poster .console {
  opacity: 0;
  transform: translateY(100%);
  transition: transform 380ms var(--ease-in), opacity 320ms var(--ease-in);
}
.resonance-page.poster {
  overflow: hidden;
}
.pities {
  flex: 0 1 190px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pity {
  --near-glow: rgba(var(--c-500-rgb), 0.65);
  min-width: 0;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-2);
}
.pity span {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}
.pity b {
  margin-left: auto;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--ink);
}
.pity span i {
  font: 800 var(--fs-label)/1 var(--font-latin);
  font-style: normal;
  color: var(--ink-3);
}
.pity svg {
  align-self: center;
  color: var(--coral-ink);
}
.pity .ui-bar {
  height: 6px;
  margin-top: 4px;
}
.pity.legendary {
  --near-glow: rgba(var(--gold-rgb), 0.72);
}
.pity.legendary svg {
  color: var(--gold);
}
/* A limited pool's own promise, in its pearl. */
.pity.featured {
  --near-glow: color-mix(in srgb, var(--holo-lilac) 85%, transparent);
}
.pity.featured svg {
  color: var(--pearl-ink);
}
.pity.featured .ui-bar > i {
  background: var(--grad-pearl);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
/* Switching pools: the stage crosses over, the bar under it stays. Between an event's box and its poster the pages go
 * across, the way the words under the title read (`slide`). */
.pool-enter-active {
  transition: opacity 300ms var(--ease-out), transform 420ms cubic-bezier(0.16, 1, 0.3, 1);
}
.pool-leave-active {
  transition: opacity 170ms cubic-bezier(0.4, 0, 1, 1), transform 170ms cubic-bezier(0.4, 0, 1, 1);
}
.pool-enter-from {
  opacity: 0;
  transform: translate(var(--slide-x, 0px), var(--slide-y, 8px));
}
.pool-leave-to {
  opacity: 0;
  transform: translateX(calc(var(--slide-x, 0px) * -1));
}
.pity.legendary .ui-bar > i {
  background: var(--grad-gold);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
/* Nearly there: past 90% of hard pity the gauge glows in its material, sweeps a soft sheen and breathes slowly. */
.near-tag {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--c-100);
  --paper: 1;
  color: var(--coral-ink);
  font: 800 10px/1.2 var(--font);
  font-style: normal;
}
.pity.legendary .near-tag {
  background: color-mix(in oklab, var(--gold-soft) 55%, #fff);
  --paper: 0;
  color: var(--ink);
}
.pity.featured .near-tag {
  background: color-mix(in srgb, var(--holo-lilac) 28%, var(--surface));
  --paper: 1;
  color: var(--night-ink);
}
.pity.near b {
  color: var(--coral-ink);
}
.pity.legendary.near b {
  color: color-mix(in oklab, var(--gold) 65%, var(--ink));
}
.pity.featured.near b {
  color: var(--night-ink);
}
.pity.near .ui-bar {
  overflow: visible;
}
.pity.near .ui-bar > i {
  position: relative;
  box-shadow: 0 0 10px 1px var(--near-glow);
  animation: near-breathe 2.8s var(--ease-in-out) infinite;
}
.pity.near .ui-bar > i::before {
  content: "";
  position: absolute;
  right: -2px;
  top: 50%;
  width: 7px;
  height: 7px;
  translate: 0 -50%;
  border-radius: 50%;
  background: #fff;
  --paper: 0;
  box-shadow: 0 0 8px 2px var(--near-glow);
}
.pity.near .ui-bar > i::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent 20%, rgba(255, 255, 255, 0.72) 50%, transparent 80%) 150% 0 / 220% 100% no-repeat;
  animation: near-sheen 2.8s var(--ease-in-out) infinite;
}
.calm .pity.near .ui-bar > i,
.calm .pity.near .ui-bar > i::after {
  animation: none;
}
.inactive .pity.near .ui-bar > i,
.inactive .pity.near .ui-bar > i::after {
  animation-play-state: paused;
}
@keyframes near-breathe {
  50% {
    box-shadow: 0 0 4px 0 color-mix(in srgb, var(--near-glow) 45%, transparent);
  }
}
@keyframes near-sheen {
  0%, 45% { background-position: 150% 0; }
  100% { background-position: -60% 0; }
}
.supply {
  container: supply / inline-size;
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
  gap: 5px;
  margin: 0;
  font-size: var(--fs-body);
  font-weight: 700;
  color: var(--ink-2);
  white-space: nowrap;
}
.supply b {
  font: 800 26px/1 var(--font-latin);
  color: var(--ink);
  transition: color var(--dur-fast);
}
.supply b.empty {
  color: var(--ink-3);
}
.supply b.abundant {
  color: var(--coral-ink);
}
.short-pill {
  margin-left: 2px;
  padding: 2px 6px;
  border-radius: var(--radius-s);
  background: var(--c-100);
  --paper: 1;
  color: var(--ink-3);
  font: 700 var(--fs-caption)/1.2 var(--font);
  font-style: normal;
}
/* Today's tap shards, set like the pity counts beside them. */
.supply .today {
  gap: 4px;
  font-size: var(--fs-label);
}
.supply .today.short {
  color: var(--ink-3);
}
.supply .today svg {
  align-self: center;
  color: var(--coral-ink);
}
.supply .today.short svg {
  color: var(--ink-3);
}
.supply .today b {
  margin-left: 2px;
  font: 800 var(--fs-strong)/1 var(--font-latin);
}
.supply .today.short b {
  color: var(--ink-2);
}
/* How far the shards are from ten draws, after the count of draws. Where the column has no room for all of it, it is
 * left out rather than cut. */
.ten-gap {
  margin-left: 2px;
  font-size: var(--fs-caption);
  font-weight: 600;
  font-style: normal;
  color: var(--ink-3);
}
@container supply (max-width: 180px) {
  .ten-gap {
    display: none;
  }
}
.done {
  flex: none;
  font-size: var(--fs-strong);
  color: var(--coral-ink);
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
/* The space bar of the row: taller, wider, and set over a deeper 4px lip with a top catchlight. */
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
/* The price under the action, so the cost of a press is never a guess. */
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
:root[data-theme="circus"] .once:not(.primary):not(:disabled) .act-cost svg:not(.night *) {
  color: var(--c-700);
}
:root[data-theme="circus"] .act.primary:not(:disabled) .act-cost svg:not(.night *) {
  color: var(--rose-gold-ink);
  fill: color-mix(in srgb, var(--rose-gold-ink) 35%, transparent);
}
:root[data-theme="circus"] .pity.near .ui-bar > i::before {
  background: var(--surface);
}
/* Two small keys in the height of the ten-draw key: the odds, and the save's own record. */
.side-keys {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.side-keys .side-key {
  width: 28px;
  padding: 0;
}
@container panel (max-width: 920px) {
  .console {
    gap: 14px;
    padding-left: 18px;
  }
  .pities {
    flex: 0 1 162px;
  }
  .short-pill,
  .ten-gap {
    display: none;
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
@container panel (max-width: 820px) {
  .console {
    gap: 12px;
    padding-left: 16px;
  }
  .pities {
    flex: 0 1 152px;
  }
  .supply .today {
    display: none;
  }
  .ten {
    min-width: 136px;
    padding: 0 16px;
  }
  .once {
    min-width: 0;
    padding: 0 14px;
  }
}
/* Narrow: the keys keep their row; the supply line gives way first. */
@container panel (max-width: 720px) {
  .console {
    gap: 8px;
    padding: 10px 10px 11px 14px;
  }
  .supply {
    display: none;
  }
  .pities {
    flex: 1 1 auto;
  }
  .keys {
    gap: 6px;
  }
  .ten {
    min-width: 0;
  }
}
@container panel (max-height: 600px) {
  .ten {
    height: 52px;
  }
  .side-keys {
    gap: 0;
  }
  .console {
    padding-top: 8px;
    padding-bottom: 9px;
  }
}

/* Probabilities table: tonal material bars, right-aligned Barlow percentages, and flat pity pills. */
.rates {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fs-body);
}
.rates th {
  padding: 2px 8px 9px;
  border-bottom: 1px solid var(--c-200);
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-3);
  text-align: right;
  white-space: nowrap;
}
.rates th:first-child {
  text-align: left;
}
.rates td {
  padding: 9px 8px;
  border-bottom: 1px solid var(--c-100);
  font-weight: 700;
  color: var(--ink);
  white-space: nowrap;
}
.rates tbody tr:last-child td {
  border-bottom: 0;
}
.tier-cell {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.swatch {
  flex: none;
  width: 4px;
  height: 13px;
  border-radius: 2px;
  background: var(--swatch, var(--c-200));
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.rates .featured-row {
  --swatch: var(--grad-pearl);
  background: linear-gradient(90deg, color-mix(in srgb, var(--holo-lilac) 18%, var(--surface)), transparent 80%);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.rates .featured-row .tier-cell {
  font-weight: 800;
  color: var(--night-ink);
}
.tier-name {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tier-when {
  font: 700 var(--fs-caption)/1 var(--font);
  color: var(--ink-3);
}
.rates .legendary {
  --swatch: var(--grad-gold);
  background: linear-gradient(90deg, color-mix(in oklab, var(--gold-soft) 28%, var(--surface)), transparent 80%);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.rates .legendary .tier-cell {
  font-weight: 800;
}
.rates .skin { --swatch: var(--c-500); }
.rates .epic { --swatch: var(--c-800); }
.rates .limited { --swatch: var(--pearl); }
.rates .rare { --swatch: var(--c-400); }
.rates .uncommon { --swatch: var(--c-300); }
.rates .common { --swatch: var(--c-200); }
.rates .holo-row {
  --swatch: var(--grad-holo);
  background: linear-gradient(90deg, color-mix(in srgb, var(--holo-lilac) 12%, var(--surface)),
    color-mix(in srgb, var(--holo-mint) 12%, var(--surface)) 55%, transparent);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.rates .num {
  text-align: right;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--ink-2);
}
.rates .num.cur {
  color: var(--ink);
}
.rates .boosted .num.cur {
  color: var(--coral-ink);
}
.rates .zero .tier-cell,
.rates .zero .num.cur {
  color: var(--ink-3);
}
.rates .holo-odds {
  text-align: right;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-2);
}
.rates .holo-odds b {
  margin-left: 3px;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  color: var(--night-ink);
}
.rates .pity-col {
  text-align: right;
  font: 800 var(--fs-label)/1 var(--font-latin);
  color: var(--ink-3);
}
.pity-pill {
  display: inline-block;
  padding: 3px 7px;
  border-radius: var(--radius-s);
  background: var(--c-100);
  --paper: 1;
  color: var(--ink-2);
  font: 800 var(--fs-caption)/1 var(--font);
  font-variant-numeric: tabular-nums;
}
.rates .featured-row .pity-pill {
  background: color-mix(in srgb, var(--holo-lilac) 24%, var(--surface));
  --paper: 1;
  color: var(--night-ink);
}
.rates .legendary .pity-pill {
  background: color-mix(in oklab, var(--gold-soft) 45%, #fff);
  --paper: 0;
  color: var(--ink);
}
.rates-wait {
  margin: 0;
  padding: 16px 0 8px;
  text-align: center;
  font-size: var(--fs-body);
  font-weight: 700;
  color: var(--ink-3);
}
.rates-note {
  margin: 12px 0 0;
  padding: 8px 12px;
  border-radius: var(--radius-s);
  background: var(--c-50);
  --paper: 1;
  font-size: var(--fs-label);
  line-height: 1.5;
  color: var(--ink-2);
}
</style>
