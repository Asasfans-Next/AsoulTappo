<script setup lang="ts">
// The radio's page (design: section 2): a coral band with the five tabs, the search key and the feedback key, the content below (a tab,
// or the detail pages stacked over it, each keeping its scroll), and the player bar at the bottom once something is
// queued. Now playing and the queue lie over the content; the player bar stays.
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { usePageActive } from "../../composables/usePageActive";
import { fmNotices } from "../../fm/notify";
import { getCurrentTrack, playerState } from "../../fm/player-store";
import { feedbackDialog, openFeedback } from "../../radio/feedback";
import { openRadioTab, radioBack, radioLayers, radioNav, radioViewKey, TABS, type RadioTab } from "../../radio/nav";
import { fm } from "../../radio/remote";
import { arrowSelect } from "../../ui/focus";
import Icon from "../../ui/Icon.vue";
import { playlistDialog } from "../../radio/personal";
import PlaylistDialog from "./PlaylistDialog.vue";
import RadioFeedback from "./RadioFeedback.vue";
import RadioToast from "./RadioToast.vue";

const TAB_PAGES = {
  home: defineAsyncComponent(() => import("./HomeTab.vue")),
  songs: defineAsyncComponent(() => import("./SongsTab.vue")),
  sessions: defineAsyncComponent(() => import("./SessionsTab.vue")),
  playlists: defineAsyncComponent(() => import("./PlaylistsTab.vue")),
  mine: defineAsyncComponent(() => import("./MineTab.vue")),
} satisfies Record<RadioTab, unknown>;
const PersonalDetail = defineAsyncComponent(() => import("./PersonalDetail.vue"));
const DETAIL_PAGES = {
  personal: PersonalDetail,
  shared: PersonalDetail,
  session: defineAsyncComponent(() => import("./SessionDetail.vue")),
  work: defineAsyncComponent(() => import("./WorkDetail.vue")),
  playlist: defineAsyncComponent(() => import("./PlaylistDetail.vue")),
  member: defineAsyncComponent(() => import("./MemberDetail.vue")),
};
const PlayerBar = defineAsyncComponent(() => import("./PlayerBar.vue"));
const NowPlaying = defineAsyncComponent(() => import("./NowPlaying.vue"));
const QueuePanel = defineAsyncComponent(() => import("./QueuePanel.vue"));
const PlayerSettings = defineAsyncComponent(() => import("./PlayerSettings.vue"));

const top = computed(() => radioNav.stack.at(-1));
const hasQueue = computed(() => playerState.queue.length > 0);
// An emptied queue closes what showed it: the next song played does not bring them back up by itself.
watch(hasQueue, (has) => {
  if (!has) radioLayers.nowPlaying = radioLayers.queue = false;
});

// ---- search in the band
const searching = ref(false);
const query = ref("");
const searchEl = ref<HTMLInputElement>();
async function openSearch() {
  searching.value = true;
  await nextTick();
  searchEl.value?.focus();
}
function submitSearch() {
  const q = query.value.trim();
  if (!q) return;
  openRadioTab("songs", { q });
  closeSearch();
}
function closeSearch() {
  searching.value = false;
  query.value = "";
}

function giveFeedback() {
  const track = getCurrentTrack();
  openFeedback(track ? { topic: "track", track } : { topic: "missing" });
}

// ---- each view keeps its scroll position
const body = ref<HTMLElement>();
const scrolls = new Map<string, number>();
let shownKey = radioViewKey();
watch(radioViewKey, async (key) => {
  if (body.value) scrolls.set(shownKey, body.value.scrollTop);
  shownKey = key;
  await nextTick();
  // A page may still be fetching its chunk: give it a frame to lay out.
  requestAnimationFrame(() => { if (body.value) body.value.scrollTop = scrolls.get(key) ?? 0; });
});
// A detail page left behind is forgotten with its scroll.
watch(() => radioNav.stack.length, (n) => {
  for (const key of [...scrolls.keys()]) if (/^\d+:/.test(key) && Number(key.split(":")[0]) > n) scrolls.delete(key);
});

const tabList = ref<HTMLElement>();
function onTabKey(e: KeyboardEvent) {
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") arrowSelect(e, tabList.value);
}

// ---- keys, only while this page is up and no field has the focus
const active = usePageActive();
function typing(e: KeyboardEvent) {
  return !!(e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable='true']");
}
function onKey(e: KeyboardEvent) {
  if (!active.value || e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
  if (radioLayers.settings || document.querySelector("[role='menu'], [aria-modal='true']")) return;
  if (e.key === "Escape") {
    if (radioLayers.queue) radioLayers.queue = false;
    else if (radioLayers.nowPlaying) radioLayers.nowPlaying = false;
    else if (searching.value) closeSearch();
    else return;
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (!hasQueue.value) return;
  if (!e.shiftKey && (e.key === " " || e.code === "Space")) {
    if ((e.target as HTMLElement | null)?.closest?.("button:focus-visible, [role='slider'], [role='menuitem']")) return;
    e.preventDefault();
    if (!e.repeat) void fm("togglePlay");
  } else if (e.shiftKey && e.key === "ArrowLeft") {
    e.preventDefault();
    void fm("prevTrack");
  } else if (e.shiftKey && e.key === "ArrowRight") {
    e.preventDefault();
    void fm("nextTrack");
  } else if (!e.shiftKey && (e.key === "m" || e.key === "M")) {
    void fm("toggleMute");
  } else if (!e.shiftKey && (e.key === "l" || e.key === "L")) {
    radioLayers.nowPlaying = !radioLayers.nowPlaying;
  }
}
onMounted(() => window.addEventListener("keydown", onKey, true));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));
</script>

<template>
  <div class="radio-wrap">
    <section class="radio-page">
      <header class="band">
        <div ref="tabList" class="tabs" role="tablist" aria-label="电台分页" @keydown="onTabKey">
          <button
            v-for="t in TABS" :key="t.id" type="button" role="tab" class="ui-tab on-coral"
            :class="{ on: radioNav.tab === t.id }" :aria-selected="radioNav.tab === t.id"
            :tabindex="radioNav.tab === t.id ? 0 : -1" @click="openRadioTab(t.id)"
          ><span>{{ t.label }}</span></button>
        </div>
        <template v-if="radioNav.tab === 'home' || radioNav.tab === 'mine'">
          <form v-if="searching" class="search" role="search" @submit.prevent="submitSearch">
            <input
              ref="searchEl" v-model="query" class="ui-input" type="search" placeholder="搜索曲库" aria-label="搜索曲库"
              @keydown.esc.stop.prevent="closeSearch" @blur="!query && closeSearch()"
            />
          </form>
          <button v-else type="button" class="search-key ui-tab on-coral" title="搜索" aria-label="搜索" @click="openSearch">
            <Icon name="search" :size="18" />
          </button>
        </template>
        <button type="button" class="feedback-key ui-tab on-coral" @click="giveFeedback"><span>反馈</span></button>
      </header>

      <div class="stage">
        <div ref="body" class="body ui-scroll">
          <div v-if="top" class="detail">
            <button type="button" class="back ui-btn small ghost" title="返回" aria-label="返回" @click="radioBack">
              <Icon name="back" :size="16" />
            </button>
            <component :is="DETAIL_PAGES[top.kind]" :id="top.id" v-bind="top.kind === 'shared' ? {shared:true} : {}" :key="`${radioNav.stack.length}:${top.kind}:${top.id}`" />
          </div>
          <!-- Kept while a detail is open, so a tab comes back as it was left (its search, filters and pages). -->
          <KeepAlive>
            <component :is="TAB_PAGES[radioNav.tab]" v-if="!top" :key="radioNav.tab" />
          </KeepAlive>
        </div>
        <Transition name="radio-cover">
          <NowPlaying v-if="active && radioLayers.nowPlaying && hasQueue" class="cover-layer" />
        </Transition>
        <Transition name="radio-side">
          <QueuePanel v-if="radioLayers.queue && hasQueue" class="side-layer" />
        </Transition>
        <RadioToast v-if="fmNotices.length" class="toast" />
      </div>

      <PlaylistDialog v-if="playlistDialog" />
      <RadioFeedback v-if="feedbackDialog" />
      <PlayerBar v-if="hasQueue" />
      <PlayerSettings v-if="radioLayers.settings" @close="radioLayers.settings = false" />
    </section>
  </div>
</template>

<style scoped>
/* Like the park: one sheet inset from the panel's ground, so the band clears the sidebar and the edge. */
.radio-wrap { height: 100%; box-sizing: border-box; padding: 14px 20px 14px 16px; }
.radio-page {
  position: relative; height: 100%; min-height: 0; display: flex; flex-direction: column;
  background: var(--surface); --paper: 1; color: var(--ink); border-radius: var(--radius-l); overflow: hidden;
  box-shadow: var(--shadow-paper);
}
.band {
  position: relative; flex: none; display: flex; align-items: center; gap: 12px; height: 76px; padding: 0 20px;
  box-sizing: border-box;
  background: linear-gradient(180deg, color-mix(in oklab, var(--c-400) 86%, #fff), var(--c-400) 28%, var(--c-500));
  --paper: 0; color: var(--ground-ink, currentColor); --focus: #fff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.44), inset 0 -1px 0 rgba(var(--c-900-rgb), 0.08);
  user-select: none;
}
:root[data-theme="aulos"] .band { background: var(--night-band); --paper: 1; box-shadow: var(--night-band-rim); }
:root[data-theme="circus"] .band { background: var(--velvet-band); --paper: 1; color: var(--on-ink); box-shadow: var(--velvet-band-rim); }
.tabs { display: flex; gap: 6px; }
.search-key { margin-left: auto; width: 36px; padding: 0; justify-content: center; }
.search { margin-left: auto; width: 280px; }
.tabs + .feedback-key { margin-left: auto; }
.search .ui-input { width: 100%; height: 36px; box-sizing: border-box; }
.stage { --field: var(--c-100); --field-shadow: none; position: relative; flex: 1; min-height: 0; }
.body { position: absolute; inset: 0; overflow-y: auto; overflow-x: hidden; padding: 18px 20px 24px; box-sizing: border-box; }
.detail { position: relative; display: flex; flex-direction: column; gap: 16px; }
.back { align-self: flex-start; width: 28px; padding: 0; justify-content: center; }
.cover-layer { position: absolute; inset: 0; z-index: 5; }
.side-layer { position: absolute; top: 0; right: 0; bottom: 0; z-index: 6; }
.toast { position: absolute; left: 0; right: 0; bottom: 12px; width: max-content; max-width: 90%; margin: 0 auto; z-index: 8; }
.radio-cover-enter-active, .radio-cover-leave-active { transition: opacity 0.2s ease, transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1); }
.radio-cover-enter-from, .radio-cover-leave-to { opacity: 0; transform: translateY(16px); }
.radio-side-enter-active, .radio-side-leave-active { transition: transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s ease; }
.radio-side-enter-from, .radio-side-leave-to { transform: translateX(24px); opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .radio-cover-enter-active, .radio-cover-leave-active, .radio-side-enter-active, .radio-side-leave-active { transition: opacity 0.15s ease; }
  .radio-cover-enter-from, .radio-cover-leave-to, .radio-side-enter-from, .radio-side-leave-to { transform: none; }
}
</style>
