<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, onUnmounted, ref, watch } from "vue";
import { settings } from "../stores/settings";
import { draws, online, shards, status } from "../stores/player";
import { noPark } from "../stores/park";
import { radioOn } from "../radio/switch";
import { activeLiveCount, noCalendar } from "../stores/liveCalendar";
import { incomeTip } from "../income";
import { inRoom, members } from "../stores/room";
import { reducedMotion, skinVars } from "../stores/theme";
import { currentTheme } from "../stores/uiTheme";
import { clamp, viewport } from "../stores/desk";
import { STANDALONE_PAGES, closePanel, fullScreen, ground, ui, type Page } from "../stores/ui";
import { STANDALONE } from "../edition";
import { isPanelWindow, setDragging } from "../composables/tauri";
import { usePageActive } from "../composables/usePageActive";
import { clearHoloCache } from "../holo/renderer";
import { getCurrentWindow } from "@tauri-apps/api/window";
import Icon from "../ui/Icon.vue";
import { EASE_OUT, nextFrame, rise } from "../ui/motion";
import { useSlider } from "../ui/useSlider";
import PageShutter from "./PageShutter.vue";
import { setLinkFull } from "./park/linkFull";
import UpdateDialog from "./UpdateDialog.vue";
import AlpacaEasterEgg from "./AlpacaEasterEgg.vue";
import { alpacaSay } from "../stores/alpaca";
import NoticeBoard from "./NoticeBoard.vue";
import UpdateRewardDialog from "./UpdateRewardDialog.vue";
import FirstMonthGift from "./FirstMonthGift.vue";
import SkinSpotlight from "./SkinSpotlight.vue";
import SignalSpotlight from "./SignalSpotlight.vue";
import TermsDialog from "./TermsDialog.vue";
import { guideLink, reportPanelQueue } from "../stores/guide";
import { agreed } from "../legal/consent";
import {
  dueNotices, noticeBoardShown, notices, openNoticeBoard, openUpdateDialog, otaRevoked, recheckRelease, updateOffer,
  updateReady, watchRelease,
} from "../stores/update";

// Every page is a chunk of its own. Opening the panel loads the page it opens on; a page turn loads its page
// behind the shutter, and the rest are fetched one by one once the first page is up.
const scheduleLoader = STANDALONE ? null : () => import("./SchedulePage.vue");
const PAGES = {
  emotes: () => import("./EmotesPage.vue"),
  resonance: () => import("./ResonancePage.vue"),
  dex: () => import("./CollectionPage.vue"),
  checkin: () => import("./CheckinPage.vue"),
  schedule: () => (scheduleLoader ? scheduleLoader() : Promise.resolve()),
  park: () => import("./ParkPage.vue"),
  fm: () => import("./radio/RadioPage.vue"),
  room: () => import("./OnlinePage.vue"),
  cheer: () => import("./CheerPage.vue"),
  settings: () => import("./SettingsPage.vue"),
} satisfies Record<Page, () => Promise<unknown>>;
const EmotesPage = defineAsyncComponent(PAGES.emotes);
const ResonancePage = defineAsyncComponent(PAGES.resonance);
const CollectionPage = defineAsyncComponent(PAGES.dex);
const CheckinPage = defineAsyncComponent(PAGES.checkin);
const SchedulePage = scheduleLoader ? defineAsyncComponent(scheduleLoader) : () => null;
const ParkPage = defineAsyncComponent(PAGES.park);
const RadioPage = defineAsyncComponent(PAGES.fm);
const OnlinePage = defineAsyncComponent(PAGES.room);
const CheerPage = defineAsyncComponent(PAGES.cheer);
const SettingsPage = defineAsyncComponent(PAGES.settings);
/** The park's coins and jackpot in the top bar, in the park's chunk. */
const ParkChips = defineAsyncComponent(() => import("./park/ParkChips.vue"));
const loadedPages = new Set<Page>();
/** Resolves once the page's code is in; a failed load is left for the page itself to show. */
const loadPage = (page: Page) => {
  loadedPages.add(page);
  return PAGES[page]().catch(() => { loadedPages.delete(page); });
};
function prefetchPage(page: Page) {
  if (!pageActive.value || !agreed.value || page === shown.value || loadedPages.has(page)) return;
  void loadPage(page);
}
const WARM_STEP_MS = 2500;
let warmTimer: ReturnType<typeof setTimeout> | undefined;
let warmIdle: number | undefined;
/** The pages still to fetch ahead; undefined until the first page is up. */
let warmQueue: Page[] | undefined;
const pageActive = usePageActive();

function cancelWarm() {
  clearTimeout(warmTimer);
  warmTimer = undefined;
  if (warmIdle !== undefined) {
    window.cancelIdleCallback(warmIdle);
    warmIdle = undefined;
  }
}
function scheduleWarm() {
  if (warmTimer !== undefined || warmIdle !== undefined || !pageActive.value || !agreed.value) return;
  warmTimer = setTimeout(() => {
    warmTimer = undefined;
    if (!pageActive.value || !agreed.value) return;
    const run = () => {
      warmIdle = undefined;
      if (!pageActive.value || !agreed.value) return;
      while (warmQueue?.length) {
        const page = warmQueue.shift()!;
        if (page === shown.value || loadedPages.has(page)) continue;
        void loadPage(page);
        if (warmQueue.length) scheduleWarm();
        return;
      }
    };
    if (window.requestIdleCallback) warmIdle = window.requestIdleCallback(run, { timeout: WARM_STEP_MS });
    else run();
  }, WARM_STEP_MS);
}
/**
 * Fetches the other pages one by one while the panel stays visible and the browser is idle.
 * Hovering or focusing a nav button prefetches its target immediately.
 */
const openingDone = ref(false);
watch(() => openingDone.value && pageActive.value && agreed.value, async (active, _, onCleanup) => {
  if (!active) return;
  let cancelled = false;
  onCleanup(() => {
    cancelled = true;
    cancelWarm();
  });
  if (!warmQueue) {
    // With reduced motion or a terms dialog, the opening can finish before the first page has mounted.
    await loadPage(shown.value);
    await nextTick();
    if (cancelled) return;
    warmQueue = (STANDALONE ? [...STANDALONE_PAGES] : Object.keys(PAGES) as Page[])
      .filter((page) => page !== shown.value && (page !== "fm" || radioOn.value));
  }
  if (warmQueue.length) scheduleWarm();
});

const emit = defineEmits<{ resetPet: [] }>();
const ALL_NAV: { id: Page; label: string; en: string; icon: string }[] = [
  { id: "emotes", label: "背包", en: "BACKPACK", icon: "backpack" },
  { id: "resonance", label: "共鸣", en: "RESONANCE", icon: "card-spark" },
  { id: "dex", label: "图鉴", en: "CODEX", icon: "codex" },
  { id: "checkin", label: "签到", en: "CHECK-IN", icon: "calendar" },
  { id: "schedule", label: "日程", en: "SCHEDULE", icon: "tv" },
  { id: "park", label: "乐园", en: "PARK", icon: "ferris" },
  { id: "fm", label: "电台", en: "FM", icon: "radio" },
  { id: "room", label: "联机", en: "ONLINE", icon: "people" },
  { id: "cheer", label: "排行", en: "RANKING", icon: "crown" },
  { id: "settings", label: "设置", en: "SETTINGS", icon: "gear" },
];
/** A key of the nav: the page it leads to (`id`), and every page it stands for (`pages`, its badge theirs together). */
interface NavKey { id: Page; label: string; en: string; icon: string; pages: readonly Page[] }
const navOf = (id: Page) => ALL_NAV.find((n) => n.id === id)!;
/** The check-in lives in the live schedule's calendar (SchedulePage.vue): one key, 日历. Without a schedule from the
 *  server the check-in is a page of its own again. */
const NAV = computed<NavKey[]>(() => {
  const one = (id: Page): NavKey => ({ ...navOf(id), pages: [id] });
  if (STANDALONE) return ALL_NAV.filter((n) => STANDALONE_PAGES.includes(n.id)).map((n) => one(n.id));
  const calendar: NavKey = noCalendar.value ? one("checkin")
    : { id: "schedule", label: "日历", en: "CALENDAR", icon: "calendar", pages: ["schedule", "checkin"] };
  return [
    one("emotes"), one("resonance"), one("dex"), calendar,
    ...(!noPark.value || ui.page === "park" ? [one("park")] : []), ...(radioOn.value ? [one("fm")] : []),
    one("room"), one("cheer"), one("settings"),
  ];
});
// The check-in asked for by itself is the calendar's, where there is one; and without one, the schedule is gone.
watch([noCalendar, () => ui.page], ([off, page]) => {
  if (off && page === "schedule") ui.page = "emotes";
  else if (!off && !STANDALONE && page === "checkin") ui.page = "schedule";
}, { immediate: true });
// A server without the radio: its page goes too.
watch([radioOn, () => ui.page], ([on, page]) => { if (!on && page === "fm") ui.page = "emotes"; });
/**
 * `dwell` keeps the covered shutter up so its title can be read; a slow mount eats into it.
 * `rise` starts the new page once the bands are on their way out.
 */
const OPEN_TIMING = { dwell: 180, rise: 150 };
const TURN_TIMING = { dwell: 50, rise: 80 };

// Over its whole screen (fullScreen) the face fills the window, or the page in the browser preview, edge to edge.
const size = computed(() => fullScreen.value
  ? { w: viewport.value.w, h: viewport.value.h }
  : isPanelWindow
    ? { w: viewport.value.w - 20, h: viewport.value.h - 20 }
    : { w: Math.min(980, viewport.value.w - 20), h: Math.min(700, viewport.value.h - 20) });
const pos = computed(() =>
  fullScreen.value ? { x: 0, y: 0 } : isPanelWindow ? { x: 10, y: 10 } : clamp(
    settings.panelX < 0
      ? { x: (viewport.value.w - size.value.w) / 2, y: (viewport.value.h - size.value.h) / 2 }
      : { x: settings.panelX, y: settings.panelY },
    size.value,
  ),
);
const live = ref<{ x: number; y: number } | null>(null);
let drag: { px: number; py: number; x: number; y: number; id: number } | null = null;

function down(e: PointerEvent) {
  if (e.button !== 0 || fullScreen.value || (e.target as HTMLElement).closest("button, input")) return;
  if (isPanelWindow) { void getCurrentWindow().startDragging(); return; }
  drag = { px: e.clientX, py: e.clientY, x: pos.value.x, y: pos.value.y, id: e.pointerId };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  void setDragging(true);
}
function move(e: PointerEvent) {
  if (drag && e.pointerId === drag.id) {
    live.value = clamp({ x: drag.x + e.clientX - drag.px, y: drag.y + e.clientY - drag.py }, size.value);
  }
}
function up(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return;
  drag = null;
  void setDragging(false);
  if (live.value) {
    settings.panelX = live.value.x;
    settings.panelY = live.value.y;
  }
  live.value = null;
}
// Escape closes the panel, or first puts it back from its whole screen; digit keys pick a page in nav order. Both
// stand down while an overlay is open, and digits also while typing.
function onKey(e: KeyboardEvent) {
  if (document.querySelector("[data-overlay]")) return;
  if (e.key === "Escape") {
    if (fullScreen.value) void setLinkFull(false);
    else closePanel();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  spellAulos(e);
  const n = Number(e.key);
  if (!Number.isInteger(n) || n < 1 || n > NAV.value.length) return;
  if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
  ui.page = NAV.value[n - 1]!.id;
}

// ---- the Aulos look's easter egg: A U L O S typed with the panel in front (not into a field) shakes it as the
// pool's film landing does, and the black alpaca says its line, the AULOS mark jolting with it.
const AULOS_WORD = "aulos";
let spelled = "";
let wordQuakeTimer = 0;
function spellAulos(e: KeyboardEvent) {
  if (!themeAulos.value || e.repeat) return;
  if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
  const letter = e.key.length === 1 ? e.key.toLowerCase() : "";
  spelled = letter ? (spelled + letter).slice(-AULOS_WORD.length) : "";
  if (spelled !== AULOS_WORD) return;
  spelled = "";
  alpacaSay("AULOS不灭!");
  joltMark();
  if (reducedMotion.value || ground.quake || ground.cut) return;
  ground.quake = "small";
  window.clearTimeout(wordQuakeTimer);
  wordQuakeTimer = window.setTimeout(() => { if (ground.quake === "small") ground.quake = ""; }, 420);
}
onBeforeUnmount(() => window.clearTimeout(wordQuakeTimer));

// ---- page turns
// ui.page moves at once (the nav highlight follows it); the shown page swaps behind the
// shutter. Clicks that outrun the animation only ever leave the latest page pending.
const shown = ref<Page>(ui.page);
const nextNav = computed(() => NAV.value.find((n) => n.pages.includes(ui.page)) ?? ALL_NAV.find((n) => n.id === ui.page) ?? ALL_NAV[0]!);
const shutter = ref<InstanceType<typeof PageShutter>>();
const body = ref<HTMLElement>();
let turning = false;
const panelLifetime = new AbortController();

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function settle(opening = false) {
  const { dwell, rise: riseDelay } = opening ? OPEN_TIMING : TURN_TIMING;
  while (!panelLifetime.signal.aborted) {
    const covered = performance.now();
    shown.value = ui.page;
    // The shutter stays down until the page's code is there, so it never lifts on an empty body.
    await loadPage(shown.value);
    await nextTick();
    await nextFrame(panelLifetime.signal);
    if (panelLifetime.signal.aborted) return;
    await pause(dwell - (performance.now() - covered));
    if (panelLifetime.signal.aborted) return;
    rise(body.value, body.value, riseDelay);
    if (!(await shutter.value?.reveal(opening))) return;
  }
}
async function turnPage() {
  if (turning) {
    if (ui.page !== shown.value) shutter.value?.rewind();
    return;
  }
  if (ui.page === shown.value) return;
  // With motion reduced, or behind a panel gone dark (ground.cut), the page swaps with no shutter.
  if (reducedMotion.value || ground.cut) {
    shown.value = ui.page;
    return;
  }
  turning = true;
  void loadPage(ui.page);
  await shutter.value?.cover();
  await settle();
  turning = false;
  if (!panelLifetime.signal.aborted && ui.page !== shown.value) void turnPage();
}
watch(() => ui.page, turnPage);

// ---- opening: the nav keys light up top to bottom and the alpaca peeks out of the bottom edge
const deco = ref<InstanceType<typeof AlpacaEasterEgg>>();
const NAV_STEP_MS = 30;
function lightUp() {
  if (reducedMotion.value) return;
  navEl.value?.querySelectorAll<HTMLElement>("button").forEach((el, i) =>
    el.animate(
      [{ opacity: 0, transform: "translateX(-10px)" }, { opacity: 1, transform: "none" }],
      { duration: 320, delay: 90 + i * NAV_STEP_MS, easing: EASE_OUT, fill: "backwards" },
    ),
  );
  (deco.value?.$el as HTMLElement | undefined)?.animate(
    [{ transform: "translate(-50%, 60%)" }, { transform: "translate(-50%, -10%)" }],
    { duration: 520, delay: 240, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)", fill: "backwards" },
  );
}
// Restoring a minimized panel, or reopening one held while closed (PanelApp.vue), activates the existing component.
let activations = 0;
onActivated(() => {
  if (activations++ === 0) return;
  lightUp();
  // A minimum version or an announcement may have been set while the panel was closed.
  void recheckRelease();
});
let stopRelease: (() => void) | undefined;
onBeforeUnmount(() => stopRelease?.());
// The panel tells the desk whether it is still on what it opens with, also while hidden (stores/guide.ts), and
// whether it is up.
const shownNow = () => {
  reportPanelQueue();
  guideLink.panelVisible = true;
};
const hiddenNow = () => { guideLink.panelVisible = false; };
onMounted(shownNow);
onActivated(shownNow);
onDeactivated(hiddenNow);
onBeforeUnmount(hiddenNow);

onMounted(async () => {
  window.addEventListener("keydown", onKey);
  stopRelease = watchRelease();
  lightUp();
  if (reducedMotion.value) { openingDone.value = true; return; }
  turning = true;
  shutter.value?.hold();
  await settle(true);
  turning = false;
  if (panelLifetime.signal.aborted) return;
  openingDone.value = true;
  if (ui.page !== shown.value) void turnPage();
});
onBeforeUnmount(() => {
  panelLifetime.abort();
  window.removeEventListener("keydown", onKey);
  if (drag) void setDragging(false);
});
// Child holo views return their canvases during unmount.
onUnmounted(clearHoloCache);

const navEl = ref<HTMLElement>();
const navThumb = ref<HTMLElement>();
useSlider(navEl, navThumb, () => ui.page);

// ---- shard balance: rolls to each new value, flashing coral when it grows
const ROLL_MS = 400;
const shownShards = ref(shards.value);
const flash = ref(0);
let primed = status.value !== null;
let roll = 0;
watch(shards, (to, from) => {
  cancelAnimationFrame(roll);
  if (!primed || reducedMotion.value) {
    primed = true;
    shownShards.value = to;
    return;
  }
  if (to > from) flash.value++;
  const base = shownShards.value;
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ROLL_MS);
    shownShards.value = Math.round(base + (to - base) * (1 - (1 - t) ** 3));
    if (t < 1) roll = requestAnimationFrame(step);
  };
  roll = requestAnimationFrame(step);
});
onBeforeUnmount(() => cancelAnimationFrame(roll));
const walletTip = computed(() => incomeTip(status.value));
const updatePillLabel = computed(() => {
  if (otaRevoked.value) return "需重启回退";
  if (updateReady.value) return "新版本已就绪";
  return updateOffer.value ? `有新版本 ${updateOffer.value.version}` : "";
});
const updatePillTip = computed(() => {
  if (otaRevoked.value) return "当前热更新已撤回，点击重启恢复";
  if (!updateOffer.value) return "";
  return updateReady.value ? `新版本 ${updateOffer.value.version} 已就绪，点击更新` : `发现新版本 ${updateOffer.value.version}`;
});

/** Where the quake's bars cross the panel (top and height in % of it), how far they slip, and when they first show. */
const QUAKE_BARS = ([
  [8, 3, 14, 0, "flip"], [19, 7, -26, 60, "tint"], [33, 2, 40, 0, "flip"], [41, 11, -18, 140, "tint"],
  [58, 4, 30, 30, "flip"], [66, 2, -44, 90, "flip"], [77, 8, 22, 200, "tint"], [90, 3, -12, 110, "flip"],
] as const).map(([y, h, dx, at, kind]) => ({ kind, style: { top: `${y}%`, height: `${h}%`, "--dx": `${dx}px`, "--at": `${at}ms` } }));

// The Aulos pool turns the sidebar's A-SOUL into AULOS, as the series' stage video opens on (`ground.aulos`): the two
// marks flicker into each other through a jolt of split colour, MARK_SWAP_MS, and back as the pool goes.
const MARK_SWAP_MS = 460;
const markSwap = ref(false);
let markSwapTimer = 0;
// The Aulos look (not the dark look, which keeps A-SOUL) keeps AULOS on the sidebar all along: nothing flickers going
// in or out of the pool, nor when the look itself changes.
const themeAulos = computed(() => currentTheme() === "aulos");
const aulosMark = computed(() => ground.aulos || themeAulos.value);
watch(() => ground.aulos, () => {
  window.clearTimeout(markSwapTimer);
  if (reducedMotion.value || themeAulos.value) return;
  markSwap.value = false;
  void nextTick(() => {
    markSwap.value = true;
    markSwapTimer = window.setTimeout(() => (markSwap.value = false), MARK_SWAP_MS);
  });
});
// Under the Aulos look, the black alpaca's AULOS不灭 jolts the AULOS mark once, as the pool's swap does.
const markJolt = ref(false);
let markJoltTimer = 0;
function joltMark() {
  window.clearTimeout(markJoltTimer);
  if (reducedMotion.value || !themeAulos.value) return;
  markJolt.value = false;
  void nextTick(() => {
    markJolt.value = true;
    markJoltTimer = window.setTimeout(() => (markJolt.value = false), MARK_SWAP_MS);
  });
}
onBeforeUnmount(() => { window.clearTimeout(markSwapTimer); window.clearTimeout(markJoltTimer); });

/** A key's badge: those of its pages together. The calendar's shows today's check-in alone while it waits, as the
 *  check-in's own key did, and the live count after. */
const keyBadge = (key: NavKey) =>
  (key.pages.includes("checkin") && badgeOf("checkin")) || key.pages.reduce((n, p) => n + badgeOf(p), 0);
function badgeOf(id: Page): number {
  if (id === "resonance") return draws.value;
  if (id === "checkin") return status.value?.checkin?.available ? 1 : 0;
  if (id === "schedule") return settings.scheduleLiveBadge ? activeLiveCount() : 0;
  if (id === "room" && inRoom.value) return members.size;
  return 0;
}
</script>

<template>
  <section
    class="panel" :class="{ full: fullScreen }" data-hit role="dialog" aria-label="AsoulTappo 面板"
    :style="{
      ...skinVars, width: `${size.w}px`, height: `${size.h}px`, left: `${(live ?? pos).x}px`, top: `${(live ?? pos).y}px`,
    }"
  >
    <span class="glow" aria-hidden="true"></span>
    <!-- What is left as the face goes dark like an old screen switched off. -->
    <i v-if="ground.cut" class="cut-dark" aria-hidden="true"></i>

    <div
      class="face"
      :class="[{ dark: ground.dark || ground.banner, whole: ground.whole, film: ground.film || ground.drawNight, calm: reducedMotion, aulos: ground.aulos, circus: ground.circus },
        ground.quake && `quake-${ground.quake}`, ground.cut && `cut-${ground.cut}`]"
    >
      <div class="main">
        <!-- A page that lies on something else than paper puts it here; the sidebar lies over it. -->
        <div class="page-ground" aria-hidden="true"></div>
        <div class="topbar" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @lostpointercapture="up">
          <span v-if="!online && !STANDALONE" class="offline" role="status"><i aria-hidden="true"></i>未连接</span>
          <ParkChips v-if="!STANDALONE && agreed && shown === 'park' && status && !noPark" />
          <button
            v-if="!STANDALONE && agreed && updateOffer"
            type="button"
            class="update-pill ui-btn small"
            :class="{ primary: updateReady, pulse: updateReady && !reducedMotion }"
            :title="updatePillTip"
            :aria-label="updatePillTip"
            :inert="ground.whole"
            @click="openUpdateDialog"
          >
            <Icon v-if="updateReady" name="spark" :size="14" />
            <span>{{ updatePillLabel }}</span>
          </button>
          <button v-if="!STANDALONE && agreed && notices.length" type="button" class="win notice-key ui-btn ghost" title="公告" aria-label="公告" @click="openNoticeBoard">
            <Icon name="megaphone" :size="17" />
            <i v-if="dueNotices.length" class="notice-dot" aria-hidden="true"></i>
          </button>
          <span v-if="!STANDALONE" class="wallet" :title="walletTip" :inert="ground.whole">
            <Icon name="shard" :size="16" />
            <b :key="flash" :class="{ gain: flash > 0 }">{{ shownShards.toLocaleString("en-US") }}</b>
          </span>
          <button
            v-if="isPanelWindow && !fullScreen" type="button" class="win ui-btn ghost" title="最小化" aria-label="最小化"
            @click="getCurrentWindow().minimize()"
          >
            <Icon name="minus" :size="16" />
          </button>
          <button type="button" class="win ui-btn ghost" title="关闭面板" aria-label="关闭面板" @click="closePanel">
            <Icon name="close" :size="16" />
          </button>
        </div>

        <main ref="body" class="body" :key="settings.serverUrl">
          <KeepAlive v-if="agreed">
            <EmotesPage v-if="shown === 'emotes'" />
            <CollectionPage v-else-if="shown === 'dex'" />
            <CheckinPage v-else-if="shown === 'checkin'" />
            <SchedulePage v-else-if="!STANDALONE && shown === 'schedule'" />
            <ParkPage v-else-if="shown === 'park'" />
            <RadioPage v-else-if="radioOn && shown === 'fm'" />
            <ResonancePage v-else-if="shown === 'resonance'" />
            <OnlinePage v-else-if="shown === 'room'" class="form-page ui-scroll" />
            <CheerPage v-else-if="shown === 'cheer'" class="form-page ui-scroll" />
            <SettingsPage v-else class="form-page ui-scroll" @reset-pet="emit('resetPet')" />
          </KeepAlive>
        </main>
      </div>

      <PageShutter ref="shutter" :title="nextNav.en" :label="nextNav.label" :away="ground.opening" />

      <aside class="side" :inert="ground.whole">
        <div
          class="logo" :class="{ swap: markSwap, jolt: markJolt }"
          @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @lostpointercapture="up"
        >
          <span class="marks">
            <span class="logo-mark" :class="{ gone: aulosMark }" role="img" aria-label="A-SOUL" :aria-hidden="aulosMark || undefined"></span>
            <span class="logo-mark aulos-mark" :class="{ gone: !aulosMark }" role="img" aria-label="AULOS" :aria-hidden="!aulosMark || undefined"></span>
          </span>
          <span class="logo-word">TAPPO</span>
          <i class="circus-logo" aria-hidden="true"></i>
        </div>

        <nav ref="navEl" aria-label="主导航">
          <i ref="navThumb" class="nav-thumb" aria-hidden="true"></i>
          <button
            v-for="(n, i) in NAV" :key="n.id" type="button"
            :class="{ on: n.pages.includes(ui.page) }" :title="`${n.label}（${i + 1}）`"
            :aria-current="n.pages.includes(ui.page) ? 'page' : undefined"
            @pointerenter="prefetchPage(n.id)"
            @focus="prefetchPage(n.id)"
            @click="ui.page = n.id"
          >
            <span class="nav-face" aria-hidden="true"></span>
            <Icon class="nav-icon" :name="n.icon" :size="20" />
            <b class="nav-label">{{ n.label }}</b>
            <i v-if="themeAulos && n.pages.includes(ui.page)" class="disc" aria-hidden="true"></i>
            <span v-if="keyBadge(n) > 0" class="pip">{{ keyBadge(n) }}</span>
          </button>
        </nav>

        <AlpacaEasterEgg ref="deco" class="side-deco" @aulos="joltMark" />
      </aside>

      <template v-if="!STANDALONE">
        <UpdateDialog />
        <NoticeBoard v-if="noticeBoardShown" />
        <SkinSpotlight v-if="agreed" />
        <SignalSpotlight v-if="agreed" />
        <UpdateRewardDialog v-if="agreed" />
        <FirstMonthGift v-if="agreed" />
      </template>
      <TermsDialog v-if="!agreed" />
      <div class="panel-overlay"></div>
      <!-- Bars of a screen breaking down, over everything while the panel quakes. -->
      <i v-if="ground.quake && !reducedMotion" class="quake-bars" :class="ground.quake" aria-hidden="true">
        <i v-for="(bar, i) in QUAKE_BARS" :key="i" :class="bar.kind" :style="bar.style"></i>
      </i>
    </div>
  </section>
</template>

<style scoped>
.panel {
  --side-w: 168px;
  position: absolute;
  z-index: 40;
  box-sizing: border-box;
  container: panel / size;
  font-family: var(--font);
  color: var(--ink);
}
.panel-enter-active {
  animation: panel-in var(--dur-slow) var(--ease-out);
}
.panel-leave-active {
  transition: opacity var(--dur-fast) var(--ease-in), transform var(--dur-fast) var(--ease-in);
}
.panel-leave-to {
  opacity: 0;
  transform: translate(16px, -10px);
}
@keyframes panel-in {
  from {
    opacity: 0;
    transform: translate(-24px, 16px);
  }
}

/* Over its whole screen (fullScreen): no depth, no corners, no sidebar. */
.panel.full .glow,
.panel.full .side {
  display: none;
}
.panel.full .face {
  --side-w: 0px;
  border-radius: 0;
}
/* Depth comes from a static blur behind the face. */
.glow {
  position: absolute;
  inset: 24px 16px 10px 24px;
  background: rgba(var(--c-900-rgb), 0.42);
  filter: blur(24px);
  will-change: transform;
}
.face {
  position: absolute;
  inset: 0;
  overflow: hidden;
  /* Never scrolled, not even by focus brought into view: else the page slides up over a strip of nothing. */
  overflow: clip;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  border-radius: var(--radius-l);
}

.main {
  position: absolute;
  inset: 0;
  z-index: 0;
  display: flex;
  flex-direction: column;
  background: var(--c-50);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.page-ground {
  position: absolute;
  inset: 0;
  z-index: -1;
  overflow: hidden;
}
/* Under the circus look, a soft warm spotlight falls from the top centre of the page onto the parchment ground. */
:root[data-brand="circus"] .face:not(.aulos):not(.dark) .page-ground {
  background: radial-gradient(
    ellipse 58% 48% at calc(50% + var(--side-w) / 2) 0%,
    color-mix(in srgb, var(--key-white-lit) 72%, transparent) 0%,
    color-mix(in srgb, var(--surface) 30%, transparent) 44%,
    transparent 100%
  );
}
/* Inside the circus tent: wedges of the roof's canvas, pink-red and mint in turn, run out from above the page's top
 * centre and fade into the parchment; flags strung along the top. Both keep off the picture pages. */
:root[data-brand="circus"] .face:not(.aulos):not(.dark):not(.whole):not(.film) .page-ground::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: repeating-conic-gradient(
    from 180deg at calc(50% + var(--side-w) / 2) -70px,
    transparent 0 4.6deg,
    rgb(158 36 48 / 0.09) 5deg 9.6deg,
    transparent 10deg 14.6deg,
    rgb(47 138 128 / 0.1) 15deg 19.6deg,
    transparent 20deg
  );
  -webkit-mask-image: radial-gradient(ellipse 80% 95% at calc(50% + var(--side-w) / 2) 0%, #000 0%, rgb(0 0 0 / 0.55) 45%, transparent 92%);
  mask-image: radial-gradient(ellipse 80% 95% at calc(50% + var(--side-w) / 2) 0%, #000 0%, rgb(0 0 0 / 0.55) 45%, transparent 92%);
}
:root[data-brand="circus"] .face:not(.aulos):not(.dark):not(.whole):not(.film) .topbar::before {
  content: "";
  position: absolute;
  z-index: -1;
  inset: 0 44px auto 0;
  height: 40px;
  pointer-events: none;
  /* Whole swags only, stopping short of the window keys. */
  background: url("../assets/brand/bunting-circus.svg") 0 0 / 240px 40px round no-repeat;
}
/* The drag handle: the shard balance (with the park's coins and jackpot on the park page) and the window keys sit on its right. */
.topbar {
  position: relative;
  z-index: 3;
  height: 46px;
  flex: none;
  margin-left: var(--side-w);
  padding-right: 8px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  cursor: grab;
  user-select: none;
}
:root[data-brand="circus"] .face:not(.aulos):not(.dark):not(.whole) .topbar {
  box-shadow: inset 0 -1px 0 var(--rose-gold-edge);
}
.topbar:active {
  cursor: grabbing;
}
.offline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-right: 8px;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--coral-ink);
}
.offline i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--c-700);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.wallet {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  margin-right: 6px;
  padding: 0 12px 0 10px;
  box-sizing: border-box;
  border-radius: var(--radius-key);
  background: var(--surface);
  --paper: 1;
  box-shadow: var(--shadow-paper);
  color: var(--c-500);
  cursor: default;
}
:root[data-brand="circus"] .face:not(.aulos) .wallet {
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--rose-gold-edge), var(--shadow-paper);
}
:root[data-brand="circus"] .face:not(.aulos) .wallet {
  color: var(--circus-teal);
}
.wallet b {
  min-width: 2ch;
  font: 800 18px/1 var(--font-latin);
  color: var(--ink);
}
.wallet b.gain {
  animation: shard-gain 600ms var(--ease-out);
}
@keyframes shard-gain {
  0%,
  30% {
    color: var(--c-600);
  }
}
.win {
  width: 32px;
  height: 32px;
  padding: 0;
}
/* On a dark picture. */
.dark .topbar {
  --focus: #fff;
}
.dark .win.ui-btn:not(:disabled) {
  color: #fff;
}
.dark .win.ui-btn:hover:not(:disabled) {
  --key-top: rgba(255, 255, 255, 0.16);
  --key-bottom: rgba(255, 255, 255, 0.16);
}
.dark .win.ui-btn:active:not(:disabled) {
  --key-top: rgba(255, 255, 255, 0.26);
  --key-bottom: rgba(255, 255, 255, 0.26);
}
.dark .offline,
.dark .offline i {
  color: #fff;
}
.dark .offline i {
  background: var(--c-400);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.dark .notice-dot {
  box-shadow: none;
}
.notice-key {
  position: relative;
  margin-right: 4px;
}
.update-pill {
  --key-lip-h: 2px;
  height: 28px;
  margin: 0 4px 2px 0;
  padding: 0 11px;
  gap: 5px;
  border-radius: 999px;
  font-size: var(--fs-label);
  font-weight: 800;
  color: var(--coral-ink);
  transition:
    opacity 300ms var(--ease-out) 620ms,
    transform var(--dur-release) var(--ease-spring),
    box-shadow var(--dur-release) var(--ease-spring),
    color var(--dur-fast);
}
.update-pill.primary {
  color: var(--ink);
}
.whole .update-pill {
  opacity: 0;
  pointer-events: none;
  transition: opacity 260ms var(--ease-out);
}
.calm .update-pill {
  transition: none;
}
.calm .update-pill::after {
  animation: none;
}
.notice-dot {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--c-700);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 0 0 2px var(--surface);
}

.body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  margin-left: var(--side-w);
}
.form-page {
  height: 100%;
  box-sizing: border-box;
  overflow: auto;
  padding: 14px 20px 28px 16px;
}

/* Modals teleport here, so they sit above the sidebar and cover the whole face. */
.panel-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
}
.panel-overlay > :deep(*) {
  pointer-events: auto;
}

/* Flat coral with a little light across the top. White focus rings on this ground. */
.side {
  --focus: #fff;
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  z-index: 2;
  width: var(--side-w);
  /* The sticker crosses onto the page. The face still clips the panel edge; modals stay above this. */
  overflow: visible;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding-top: 22px;
  background: var(--grad-sky);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  user-select: none;
  transition: transform 620ms cubic-bezier(0.2, 0.7, 0.2, 1) 520ms;
}
/* While a picture is seen by itself: the sidebar is off to the left, the balance out of the way. */
.whole .side {
  transform: translateX(calc(-100% - 12px));
  transition: transform 420ms cubic-bezier(0.5, 0, 0.75, 0.4);
}
.wallet {
  transition: opacity 300ms var(--ease-out) 620ms;
}
.whole .wallet {
  opacity: 0;
  pointer-events: none;
  transition: opacity 260ms var(--ease-out);
}
/* A pool's film is up over the whole panel, or a reveal over its stage (ground.drawNight): the page, the sidebar and the
 * balance are gone in the same frame, and come back as it pushes into the stage or the reveal leaves, the page fading in
 * and the sidebar sliding back. */
.body {
  transition: opacity 700ms var(--ease-out) 250ms;
}
.film .body,
.film .side,
.film .wallet,
.film .update-pill {
  visibility: hidden;
  opacity: 0;
  transition: none;
}
.calm .side,
.calm .wallet {
  transition: none;
}

.logo {
  flex: none;
  width: 120px;
  margin-left: 22px;
  display: flex;
  flex-direction: column;
  cursor: grab;
}
.logo:active {
  cursor: grabbing;
}
/* A-SOUL, or AULOS in its place on the Aulos pool, both on the bottom line over TAPPO. */
.marks {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 3.172;
}
.logo-mark {
  position: absolute;
  inset: 0;
  background: #fff;
  --paper: 0;
  color: var(--ground-ink, currentColor);
  mask: url("../assets/brand/asoul-logo.svg") center / contain no-repeat;
  -webkit-mask: url("../assets/brand/asoul-logo.svg") center / contain no-repeat;
}
.logo-mark.aulos-mark {
  top: auto;
  aspect-ratio: 3.861;
  background: linear-gradient(180deg, #fff 30%, #ffd2ae);
  --paper: 0;
  color: var(--ground-ink, currentColor);
  mask-image: url("../assets/brand/aulos-logo.svg");
  -webkit-mask-image: url("../assets/brand/aulos-logo.svg");
}
.logo-mark.gone {
  opacity: 0;
}
/* Swapping, the two flicker into each other, the pair jolting in split colour. */
.logo.swap .marks {
  animation: mark-jolt var(--mark-swap, 460ms) steps(1, end) both;
}
.logo.swap .logo-mark {
  animation: mark-out var(--mark-swap, 460ms) steps(1, end) both;
}
.logo.swap .logo-mark.gone {
  animation-name: mark-in;
}
@keyframes mark-out {
  0%, 22%, 48%, 74%, 100% { opacity: 0; }
  12%, 36%, 60% { opacity: 1; }
}
@keyframes mark-in {
  0%, 22%, 48%, 74% { opacity: 1; }
  12%, 36%, 60%, 100% { opacity: 0; }
}
@keyframes mark-jolt {
  0% { translate: -4px 0; filter: drop-shadow(-3px 0 rgb(64 236 255 / 0.9)) drop-shadow(3px 0 rgb(255 52 196 / 0.9)); }
  22% { translate: 5px 1px; filter: drop-shadow(4px 0 rgb(64 236 255 / 0.9)) drop-shadow(-4px 0 rgb(255 52 196 / 0.9)); }
  48% { translate: -2px 0; filter: drop-shadow(-2px 0 rgb(64 236 255 / 0.8)) drop-shadow(2px 0 rgb(255 52 196 / 0.8)); }
  74% { translate: 1px 0; filter: none; }
  100% { translate: 0 0; filter: none; }
}
/* Right-aligned under the mark; the negative margin takes back the trailing letter-spacing. */
.logo-word {
  align-self: flex-end;
  margin: 5px -0.32em 0 0;
  font: 800 13px/1 var(--font-latin);
  letter-spacing: 0.32em;
  color: #fff;
}

nav {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 20px;
}
/* The selected page is a cream tab that runs off the sidebar's edge into the page, curving away above and below. */
.nav-thumb {
  --seam: 12px;
  position: absolute;
  left: 0;
  top: 0;
  opacity: 0;
  border-radius: var(--seam) 0 0 var(--seam);
  background: var(--thumb);
  transform-origin: 0 50%;
  will-change: transform;
}
.nav-thumb::before,
.nav-thumb::after {
  content: "";
  position: absolute;
  right: 0;
  width: var(--seam);
  height: var(--seam);
}
.nav-thumb::before {
  bottom: 100%;
  background: radial-gradient(circle at 0 0, transparent var(--seam), var(--thumb) calc(var(--seam) + 0.5px));
}
.nav-thumb::after {
  top: 100%;
  background: radial-gradient(circle at 0 100%, transparent var(--seam), var(--thumb) calc(var(--seam) + 0.5px));
}
nav button {
  position: relative;
  isolation: isolate;
  width: calc(100% - 12px);
  height: 44px;
  margin-left: 12px;
  flex: none;
  /* Right padding = face right inset + left padding, so the pip sits as far inside the face as the icon. */
  padding: 0 26px 0 14px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 0;
  background: none;
  color: #fff;
  font: inherit;
  cursor: pointer;
  transition: color var(--dur-base);
}
nav button:focus-visible {
  outline-offset: -3px;
}
nav button.on {
  --focus: var(--ink);
  color: var(--ink);
  cursor: default;
}
/* A low coral key: invisible at rest, its face comes up under the pointer and sinks when pressed.
 * Equal top and bottom insets keep the face centred on the content, which moves with it. */
.nav-face {
  position: absolute;
  inset: 5px 12px 5px 0;
  z-index: -1;
  border-radius: var(--radius-key);
  background: linear-gradient(180deg, color-mix(in oklab, var(--c-400) 70%, #fff), var(--c-400));
  --paper: 0;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 3px 0 var(--c-600), var(--shadow-key);
  opacity: 0;
  transform: translateY(3px);
  transition:
    opacity var(--dur-fast),
    transform var(--dur-release) var(--ease-spring),
    box-shadow var(--dur-release) var(--ease-spring);
}
nav button:not(.on):hover .nav-face {
  opacity: 1;
  transform: translateY(-1px);
}
nav button:not(.on):active .nav-face {
  transform: translateY(2px);
  box-shadow: 0 0 0 var(--c-600), 0 1px 2px -1px rgba(var(--shadow-rgb), 0.2);
  transition-duration: var(--dur-press), var(--dur-press), var(--dur-press);
  transition-timing-function: ease-out;
}
.nav-icon,
.nav-label,
.pip {
  transition: transform var(--dur-release) var(--ease-spring);
}
nav button:not(.on):hover > :not(.nav-face) {
  transform: translateY(-1px);
}
nav button:not(.on):active > :not(.nav-face) {
  transform: translateY(2px);
  transition-duration: var(--dur-press);
  transition-timing-function: ease-out;
}
.nav-label {
  flex: 1;
  min-width: 0;
  text-align: left;
  font: 800 16px/1 var(--font);
  white-space: nowrap;
}
nav button.on .nav-label {
  color: var(--coral-ink);
}
.pip {
  flex: none;
  min-width: 22px;
  height: 18px;
  padding: 0 6px;
  box-sizing: border-box;
  border-radius: 9px;
  background: #fff;
  --paper: 0;
  color: var(--coral-ink);
  font: 800 var(--fs-body)/18px var(--font-latin);
  text-align: center;
}
/* The Aulos look: the page open is a small record turning at the end of its key, as the O of AULOS is one. */
.disc {
  /* At the very end of the key, after its count if it has one: out of the row, so the label keeps its room. */
  position: absolute;
  right: 5px;
  top: 50%;
  margin-top: -8px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background:
    radial-gradient(circle, #fff 0 0.9px, transparent 1.2px),
    radial-gradient(circle at 50% 30%, rgb(255 255 255 / 0.85) 0 0.7px, transparent 1px),
    radial-gradient(circle, var(--c-500) 0 4.4px, transparent 4.8px),
    conic-gradient(from 20deg, transparent 0 30deg, rgb(255 255 255 / 0.2) 52deg, transparent 74deg 210deg,
      rgb(255 255 255 / 0.12) 232deg, transparent 254deg),
    repeating-radial-gradient(circle, #19191d 0 0.8px, #2b2b32 0.8px 1.6px);
  box-shadow: 0 0 0 1px rgb(0 0 0 / 0.7), 0 2px 4px rgb(0 0 0 / 0.5);
  animation: disc-turn 2.4s linear infinite;
}
.calm .disc {
  animation: none;
}
@keyframes disc-turn {
  to { rotate: 1turn; }
}
:root[data-brand="circus"] .face:not(.aulos) nav button:not(.on) .pip {
  background: var(--circus-mint);
  color: var(--circus-teal-ink);
}
nav button.on .pip {
  background: var(--c-500);
  --paper: 0;
  color: var(--ink);
}
/* On the Aulos pool the sidebar is the stage's night: graphite, the page's tab the stage's black running into it, the
 * page picked lit in the title's fire. Now and then it jolts as the screen breaks down, its words split in colour. */
.side {
  --thumb: var(--c-50);
}
.face.aulos .side,
:root[data-theme="aulos"] .face .side {
  --focus: #ffb27a;
  background: linear-gradient(180deg, #1b1b1f, #111113 46%, #0d0d0f);
  box-shadow: inset -1px 0 0 rgb(255 255 255 / 0.06);
}
.face.aulos .side {
  animation: side-jolt 7.4s steps(1, end) 1.2s infinite;
}
/* Where the page lies on the stage's night, the stage video runs under the sidebar: the graphite is a little clear over
 * it, and the page's tab clearer still, opening onto the stage. In a column on paper the tab is the paper's. */
.face.aulos.dark .side {
  --thumb: rgb(10 10 11 / 0.45);
  background: linear-gradient(180deg, rgb(27 27 31 / 0.78), rgb(17 17 19 / 0.78) 46%, rgb(13 13 15 / 0.78));
}
.face.aulos nav button,
:root[data-theme="aulos"] .face nav button {
  color: #c9c8cf;
}
:root:not([data-theme="aulos"]) .face.aulos:not(.dark) nav button.on,
:root:not([data-theme="aulos"]) .face.aulos:not(.dark) nav button.on .nav-label {
  color: var(--c-700);
}
.face.aulos nav button.on,
.face.aulos nav button.on .nav-label,
:root[data-theme="aulos"] .face nav button.on,
:root[data-theme="aulos"] .face nav button.on .nav-label {
  color: #ffb27a;
}
.face.aulos .nav-face,
:root[data-theme="aulos"] .face .nav-face {
  background: linear-gradient(180deg, rgb(255 255 255 / 0.13), rgb(255 255 255 / 0.06));
  box-shadow: 0 3px 0 rgb(0 0 0 / 0.5);
}
.face.aulos nav {
  animation: words-split 7.4s steps(1, end) 1.2s infinite;
}
.face.aulos .marks {
  animation: mark-glitch 7.4s steps(1, end) 1.2s infinite;
}
.face.aulos .logo.swap .marks {
  animation: mark-jolt var(--mark-swap, 460ms) steps(1, end) both;
}
/* The Aulos look keeps the pool's glitch on its AULOS mark alone, and the alpaca's line jolts it once; the dark look
 * keeps A-SOUL still. */
:root[data-brand="aulos"] .face .marks {
  animation: mark-glitch 7.4s steps(1, end) 1.2s infinite;
}
:root[data-brand="aulos"] .face .logo.jolt .marks {
  animation: mark-jolt var(--mark-swap, 460ms) steps(1, end) both;
}
:root[data-brand="aulos"] .face.calm .marks {
  animation: none;
}
.face.aulos .side::after {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0;
  background:
    linear-gradient(180deg, transparent 23%, rgb(255 255 255 / 0.9) 23%, rgb(255 255 255 / 0.9) 24.2%, transparent 24.2%,
      transparent 51%, rgb(64 236 255 / 0.7) 51%, rgb(64 236 255 / 0.7) 53.5%, transparent 53.5%,
      transparent 71%, rgb(255 255 255 / 0.9) 71%, rgb(255 255 255 / 0.9) 71.6%, transparent 71.6%);
  mix-blend-mode: difference;
  animation: side-bars 7.4s steps(1, end) 1.2s infinite;
}
@keyframes side-jolt {
  0%, 90.2%, 91.4%, 93.4%, 100% { translate: 0 0; }
  90% { translate: -3px 0; }
  91% { translate: 4px 0; }
  93% { translate: -2px 1px; }
}
@keyframes words-split {
  0%, 91.4%, 100% { text-shadow: none; }
  90% { text-shadow: -2px 0 rgb(64 236 255 / 0.85), 2px 0 rgb(255 52 196 / 0.85); }
  91% { text-shadow: 3px 0 rgb(64 236 255 / 0.85), -3px 0 rgb(255 52 196 / 0.85); }
}
@keyframes mark-glitch {
  0%, 90.8%, 92.2%, 100% { translate: 0 0; filter: none; }
  90% { translate: 3px 0; filter: drop-shadow(-3px 0 rgb(64 236 255 / 0.9)) drop-shadow(3px 0 rgb(255 52 196 / 0.9)); }
  91.6% { translate: -4px 0; filter: drop-shadow(3px 0 rgb(64 236 255 / 0.9)) drop-shadow(-3px 0 rgb(255 52 196 / 0.9)); }
}
@keyframes side-bars {
  0%, 90.6%, 91.6%, 100% { opacity: 0; translate: 0 0; }
  90% { opacity: 1; translate: 0 0; }
  91% { opacity: 1; translate: 0 -9%; }
}
/* On the 好戏开场 pool (in every look) and across the panel under the circus look, the sidebar is the circus tent's red
 * velvet: deep vertical folds under a static warm-white top spotlight, edged on the right by a 1px rose-gold hairline
 * fading at both ends. */
.side::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  opacity: 0;
  background:
    linear-gradient(
      180deg,
      transparent 0%,
      color-mix(in srgb, var(--rose-gold-edge, #E2A98C) 72%, transparent) 14%,
      var(--rose-gold-edge, #E2A98C) 30%,
      var(--rose-gold-edge, #E2A98C) 70%,
      color-mix(in srgb, var(--rose-gold-edge, #E2A98C) 72%, transparent) 86%,
      transparent 100%
    ) right top / 1px 100% no-repeat,
    radial-gradient(
      ellipse 70% 34% at 50% 0%,
      rgb(255 245 228 / 0.25) 0%,
      rgb(255 232 204 / 0.11) 42%,
      rgb(255 220 185 / 0.02) 74%,
      transparent 100%
    ),
    linear-gradient(180deg, transparent 0%, transparent 56%, rgb(18 2 5 / 0.48) 100%),
    repeating-linear-gradient(
      90deg,
      rgb(20 1 6 / 0.52) 0px,
      rgb(20 1 6 / 0.24) 6px,
      rgb(255 176 154 / 0.14) 13px,
      rgb(255 176 154 / 0.09) 16px,
      rgb(20 1 6 / 0.28) 22px,
      rgb(20 1 6 / 0.52) 28px
    ),
    linear-gradient(180deg, #881924, var(--velvet, #7c1722) 48%, #4d0a13);
  transition: opacity 520ms var(--ease-out);
}
.face.circus .side::before,
:root[data-brand="circus"] .face:not(.aulos) .side::before {
  opacity: 1;
}
/* Back from the 好戏开场 picture seen by itself, the sidebar comes in with the action bar (ResonancePage.vue .console),
 * over the picture's edge as it grows to its place. */
.face.circus:not(.whole) .side {
  transition-delay: 300ms;
}
.calm .side::before {
  transition: none;
}
/* Velvet foregrounds: direct ink is white, unselected nav keys use rose-gold ink over a warm velvet hover face, while
 * the selected tab (.on) keeps its cutout thumb and theme-matched contrast. */
:root .face.circus .side,
:root[data-brand="circus"] .face:not(.aulos) .side {
  --focus: var(--rose-gold-ink, #F6C9AE);
  color: var(--on-ink);
  box-shadow: none;
}
:root .face.circus nav button:not(.on),
:root[data-brand="circus"] .face:not(.aulos) nav button:not(.on) {
  color: var(--rose-gold-ink, #F6C9AE);
}
:root .face.circus nav button:not(.on):hover,
:root[data-brand="circus"] .face:not(.aulos) nav button:not(.on):hover {
  color: var(--on-ink);
}
:root .face.circus .nav-face,
:root[data-brand="circus"] .face:not(.aulos) .nav-face {
  background: linear-gradient(180deg, rgb(255 220 200 / 0.16), rgb(255 220 200 / 0.07));
  box-shadow: inset 0 1px 0 rgb(255 214 170 / 0.22), 0 3px 0 #3e0810, 0 4px 8px -3px rgb(30 2 8 / 0.55);
}
:root .face.circus nav button:not(.on):active .nav-face,
:root[data-brand="circus"] .face:not(.aulos) nav button:not(.on):active .nav-face {
  box-shadow: inset 0 1px 0 rgb(255 214 170 / 0.14), 0 0 0 #3e0810, 0 1px 2px -1px rgb(30 2 8 / 0.45);
}
/* 阿草 as the black alpaca of its stickers (docs/assets/aulos-logo/black-alpaca/), cut out in black: on the pool and
 * under the Aulos look, not the dark look. */
.face.aulos .side-deco :deep(.alpaca-button),
:root[data-brand="aulos"] .face .side-deco :deep(.alpaca-button) {
  background-image: url("../assets/brand/side-alpaca-black.webp");
  filter: drop-shadow(1.5px 0 0 #000) drop-shadow(-1.5px 0 0 #000) drop-shadow(0 1.5px 0 #000) drop-shadow(0 -1.5px 0 #000)
    drop-shadow(0 4px 7px rgb(0 0 0 / 0.5));
}
.calm.aulos .side,
.calm.aulos nav,
.calm.aulos .marks,
.calm.aulos .side::after {
  animation: none;
}
/* On the 好戏开场 pool (in every look) and under the circus look, the alpaca wears a clown's nose and hat and a
 * ringmaster's coat; its picture is taller by the hat, which rises over its box. */
.face.circus .side-deco :deep(.alpaca-button),
:root[data-brand="aulos"] .face.circus .side-deco :deep(.alpaca-button),
:root[data-brand="circus"] .face:not(.aulos) .side-deco :deep(.alpaca-button) {
  top: calc(-120 / 620 * 100%);
  height: auto;
  background-image: url("../assets/brand/side-alpaca-circus.webp");
  filter: var(--contour) drop-shadow(0 4px 7px rgba(var(--shadow-rgb), .3));
}
.face.circus .side-deco :deep(.alpaca-button:focus-visible),
:root[data-brand="circus"] .face:not(.aulos) .side-deco :deep(.alpaca-button:focus-visible) {
  outline-color: var(--focus);
}
/* And A-SOUL TAPPO is drawn in the rose-gold lettering of the pool's CIRCUS ADVENTURE title, taking the place of the
 * mark and the word, coming and going with the velvet. */
.logo {
  position: relative;
}
.marks,
.logo-word,
.circus-logo {
  transition: opacity 520ms var(--ease-out);
}
.circus-logo {
  position: absolute;
  left: 50%;
  top: 50%;
  width: calc(136 / 120 * 100%);
  aspect-ratio: 2.009;
  translate: -50% -50%;
  pointer-events: none;
  opacity: 0;
  background: url("../assets/brand/logo-circus.webp") center / contain no-repeat;
  filter: drop-shadow(0 1px 0 rgb(70 8 16 / 0.6));
}
.face.circus .marks,
.face.circus .logo-word,
:root[data-brand="circus"] .face:not(.aulos) .marks,
:root[data-brand="circus"] .face:not(.aulos) .logo-word {
  opacity: 0;
}
.face.circus .circus-logo,
:root[data-brand="circus"] .face:not(.aulos) .circus-logo {
  opacity: 1;
}
.calm .marks,
.calm .logo-word,
.calm .circus-logo {
  transition: none;
}

/* Switched off like an old screen: the picture squeezes into a white-hot line, the line into a point, and the dark
 * behind the face is left; it stays dark until the face is let back (SignalSpotlight.vue). */
.cut-dark {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-l);
  background: #000;
}
.face.cut-off {
  animation: cut-off 720ms cubic-bezier(0.55, 0, 0.8, 0.3) forwards;
}
.face.cut-black {
  opacity: 0;
}
@keyframes cut-off {
  0% { transform: none; filter: none; }
  10% { transform: scale(1.01, 0.96); filter: brightness(1.5) contrast(1.3); }
  46% { transform: scale(1, 0.006); filter: brightness(4) saturate(0); opacity: 1; }
  74% { transform: scale(0.012, 0.006); filter: brightness(6) saturate(0); opacity: 1; }
  100% { transform: scale(0, 0.006); filter: brightness(6) saturate(0); opacity: 0; }
}
.calm.cut-off {
  animation: none;
  opacity: 0;
}
/* The panel jolting for a moment as the Aulos pool's film lands in its stage: its colours go wrong, bars of it
 * inverted or tinted and slipped sideways. */
.face.quake-small {
  animation: quake-small 420ms steps(1, end) both;
}
@keyframes quake-small {
  0% { translate: -5px 1px; filter: hue-rotate(70deg) saturate(1.8); }
  18% { translate: 4px 0; filter: none; }
  40% { translate: -2px 0; filter: contrast(1.5) brightness(1.2); }
  60% { translate: 0 0; filter: none; }
  100% { translate: 0 0; filter: none; }
}
.quake-bars {
  position: absolute;
  inset: 0;
  z-index: 6;
  pointer-events: none;
  overflow: hidden;
}
.quake-bars > i {
  position: absolute;
  left: -4%;
  right: -4%;
  opacity: 0;
}
.quake-bars .flip {
  background: #fff;
  --paper: 0;
  color: var(--ground-ink, currentColor);
  mix-blend-mode: difference;
}
.quake-bars .tint {
  -webkit-backdrop-filter: hue-rotate(150deg) saturate(2.4);
  backdrop-filter: hue-rotate(150deg) saturate(2.4);
}
.quake-bars.small > i {
  animation: quake-bar 360ms steps(1, end) calc(var(--at) / 3) both;
}
.quake-bars.small > i:nth-child(even) {
  display: none;
}
@keyframes quake-bar {
  0% { opacity: 1; translate: var(--dx) 0; }
  12% { opacity: 0; }
  26% { opacity: 1; translate: calc(var(--dx) * -1.6) 0; }
  38% { opacity: 0; }
  55% { opacity: 1; translate: calc(var(--dx) * 0.7) 2px; }
  64% { opacity: 0; }
  78% { opacity: 1; translate: calc(var(--dx) * -0.4) 0; }
  84%, 100% { opacity: 0; }
}

/* The alpaca and its surprise sticker peek up from the bottom edge. */
.side-deco {
  position: absolute;
  left: 50%;
  bottom: -46px;
  width: 104px;
  aspect-ratio: 420 / 620;
  transform: translate(-50%, -10%);
}

@container panel (max-width: 760px) {
  .face {
    --side-w: 140px;
  }
  .logo {
    width: 100px;
    margin-left: 18px;
  }
  .logo-word {
    font-size: var(--fs-label);
  }
  nav button {
    width: calc(100% - 8px);
    margin-left: 8px;
    gap: 8px;
    padding: 0 20px 0 10px;
  }
  .nav-face {
    right: 10px;
  }
  .side-deco {
    bottom: -40px;
    width: 96px;
  }
}
/* Below these heights the alpaca would run into the last nav item. */
@container panel (max-height: 660px) {
  nav {
    margin-top: 14px;
    gap: 3px;
  }
  nav button {
    height: 40px;
  }
  .side-deco {
    bottom: -36px;
    width: 84px;
  }
}
@container panel (max-height: 580px) {
  .side {
    padding-top: 14px;
  }
  nav {
    margin-top: 12px;
    gap: 2px;
  }
  nav button {
    height: 36px;
  }
  .nav-face {
    top: 3px;
    bottom: 3px;
  }
  .side-deco {
    display: none;
  }
}
</style>
