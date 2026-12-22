<script setup lang="ts">
import { addTracks } from "../../radio/personal";
// Favorites and recent plays share a row of view, ordering, playback and account controls.
import { computed, onActivated, ref, toRef, watch } from "vue";
import { fmAccountId } from "../../fm/account";
import { isPerformanceAudioPlayable, type PerformanceDTO } from "../../fm/asfm";
import { favoriteTracks, favoritesStatus, localFavoriteCount } from "../../fm/favorites-store";
import { recentState } from "../../fm/recent-store";
import { formatNumber, shuffleArray } from "../../fm/songs-state";
import { Api, type ServerInfo } from "../../net/api";
import { toHttpBase } from "../../net/protocol";
import { accountLoginTrusted } from "../../net/trust";
import { orderedFavoriteTracks, playableFavorites, type FavoriteOrder } from "../../radio/favorite-tracks";
import { openRadioTab, radioNav } from "../../radio/nav";
import { useRecentLookup } from "../../radio/recent-lookup";
import { fm } from "../../radio/remote";
import { recentDays } from "../../radio/track-days";
import type { TrackListItem } from "../../radio/trackText";
import { activeAccount, saveCode } from "../../stores/player";
import { settings } from "../../stores/settings";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Icon from "../../ui/Icon.vue";
import Modal from "../../ui/Modal.vue";
import SegTabs from "../../ui/SegTabs.vue";
import AccountDialog from "../AccountDialog.vue";
import Cover from "./Cover.vue";
import type { RadioMenuItem } from "./RadioMenu.vue";
import RadioPicker from "./RadioPicker.vue";
import LoadState from "../../ui/LoadState.vue";
import TrackList from "./TrackList.vue";
import TrackSkeleton from "./TrackSkeleton.vue";

const views = [{ id: "favorites" as const, label: "收藏" }, { id: "recent" as const, label: "最近播放" }];
const user = computed(() => activeAccount()?.user);
const avatar = computed(() => {
  const account = user.value;
  return account && "avatarUrl" in account && typeof account.avatarUrl === "string" ? account.avatarUrl : null;
});
const signingIn = ref(false);
const info = ref<ServerInfo | null>(null);
watch(() => settings.serverUrl, async (url, _, cleanup) => {
  const server = toHttpBase(url);
  let current = true;
  cleanup(() => { current = false; });
  info.value = null;
  try {
    const result = await new Api(() => server, () => saveCode.value).info();
    if (current) info.value = result;
  } catch { /* Account login needs server metadata. */ }
}, { immediate: true });
const mainApi = computed(() => {
  const i = info.value;
  return i?.accountLogin && i.mainApi && accountLoginTrusted(toHttpBase(settings.serverUrl), i.mainApi) ? i.mainApi : null;
});
function signedIn(message: string) {
  signingIn.value = false;
  void fm("notify", message);
}

const orderOptions = [{ value: "added", label: "添加时间" }, { value: "date", label: "演唱日期" }] as const;
const order = ref<FavoriteOrder>("added");
const newestFirst = ref(true);
const direction = computed(() => newestFirst.value ? "由早到晚" : "由晚到早");
const favorites = computed(() => orderedFavoriteTracks(favoriteTracks.value, order.value, newestFirst.value));
const favoriteQueue = computed(() => playableFavorites(favorites.value));
const statusFailed = computed(() => favoritesStatus.value.error?.startsWith("收藏曲目状态更新失败"));
const favoriteError = computed(() => statusFailed.value ? "收藏曲目状态更新失败" : favoritesStatus.value.error);
function removedMenu(item: TrackListItem): RadioMenuItem[] {
  return [{ label: "移出收藏", icon: "star5", run: () => void fm("removeFavorite", item.id) }];
}

const merging = ref(false);
const skipped = ref(0);
const clearLocal = ref(false);
async function mergeFavorites() {
  merging.value = true;
  try {
    const result = await fm("mergeLocalFavorites");
    skipped.value = result.skipped;
    if (result.merged) void fm("notify", `已把 ${result.merged} 首合并到账号`);
  } catch (error) {
    void fm("notify", error instanceof Error ? error.message : "合并收藏失败，请重试");
  } finally {
    merging.value = false;
  }
}
async function clearGuestFavorites() {
  clearLocal.value = false;
  if (await fm("clearLocalFavorites")) void fm("notify", "已清空本机收藏");
}

const recent = computed(() => radioNav.mineView === "recent");
const data = computed(() => recent.value && fmAccountId.value ? recentState.data : null);
const recentItems = computed(() => data.value?.items ?? []);
const { tracks, storedIds, failed, pending, retry } = useRecentLookup(recentItems, toRef(recentState, "accountEpoch"));
const now = ref(Date.now());
onActivated(() => { now.value = Date.now(); });
watch([recent, fmAccountId, () => recentState.accountEpoch], () => {
  now.value = Date.now();
  if (recent.value && fmAccountId.value && recentState.status === "idle") void fm("loadRecent");
}, { immediate: true });
const groups = computed(() => recentDays(tracks.value, now.value));
const recentQueue = computed(() => tracks.value.map(({ track }) => track).filter(isPerformanceAudioPlayable));
const recentError = computed(() => failed.value || recentState.status === "error");
const loadingRecent = computed(() => pending.value || (user.value && !data.value && !recentError.value));
function retryRecent() {
  if (recentState.status === "error") void fm("loadRecent");
  if (failed.value) retry();
}
async function removeTrack(ids: string[]) {
  try {
    await fm("removeRecent", ids);
  } catch {
    void fm("notify", "删除失败，请重试");
  }
}
function extraMenu(track: PerformanceDTO): RadioMenuItem[] {
  const ids = storedIds.value.get(track.id);
  return ids ? [{ label: "从最近播放中移除", icon: "close", run: () => void removeTrack(ids) }] : [];
}

const saving = ref(false);
const confirmingFor = ref<number | null>(null);
watch(() => recentState.accountEpoch, () => {
  confirmingFor.value = null;
  clearLocal.value = false;
  skipped.value = 0;
});
async function clearHistory() {
  const epoch = confirmingFor.value;
  if (epoch === null) return;
  saving.value = true;
  try {
    await fm("clearRecent", epoch);
    confirmingFor.value = null;
  } catch {
    void fm("notify", "清空失败，请重试");
  } finally {
    saving.value = false;
  }
}
async function toggleHistory(event: Event) {
  const box = event.target as HTMLInputElement;
  const enabled = box.checked;
  box.checked = !enabled;
  saving.value = true;
  try {
    await fm("setHistoryEnabled", enabled);
  } catch {
    void fm("notify", "设置保存失败，请重试");
  } finally {
    saving.value = false;
  }
}

const queue = computed(() => recent.value ? recentQueue.value : favoriteQueue.value);
const canPlay = computed(() => queue.value.length && (recent.value ? !loadingRecent.value : favoritesStatus.value.loaded && !statusFailed.value));
const count = computed(() => recent.value ? tracks.value.length : favorites.value.length);
</script>

<template>
  <section class="mine">
    <header class="tools">
      <SegTabs v-model="radioNav.mineView" :tabs="views" label="我的" />
      <h2 v-if="recent ? data && !pending : favoritesStatus.loaded" class="count numbers">{{ formatNumber(count) }} 首</h2>
      <button v-if="!recent && favoriteQueue.length" type="button" class="ui-btn small ghost" @click="addTracks(favoriteQueue,'我的收藏')">加入歌单</button>
      <template v-if="!recent">
        <RadioPicker label="收藏排序依据" :options="orderOptions" :value="order" @pick="order = $event" />
        <button type="button" class="ui-btn ghost small icon" :title="direction" :aria-label="'切换为' + direction" @click="newestFirst = !newestFirst">
          <Icon name="send" :size="16" :class="{ down: newestFirst }" />
        </button>
      </template>
      <template v-else>
        <label class="toggle" :title="!user ? '登录后可记录最近播放' : undefined">
          <input class="ui-switch" type="checkbox" :checked="data?.historyEnabled ?? false" :disabled="saving || !data" @change="toggleHistory" />
          记录最近播放
        </label>
        <button type="button" class="ui-btn small ghost" :disabled="saving || !data?.items.length" @click="confirmingFor = recentState.accountEpoch">清空</button>
      </template>
      <div v-if="!recent || data" class="play">
        <button type="button" class="ui-btn primary" :disabled="!canPlay" @click="fm('playQueue', queue)">
          <Icon name="play" :size="16" />播放全部
        </button>
        <button type="button" class="ui-btn ghost shuffle" :disabled="!canPlay" title="随机播放" aria-label="随机播放" @click="fm('playQueue', shuffleArray(queue))">
          <Icon name="shuffle" :size="18" />
        </button>
      </div>
      <div class="account">
        <template v-if="user">
          <Cover v-if="avatar" class="avatar" :url="avatar" size="xs" />
          <CharacterAvatar v-else class="avatar" :character="settings.character" :size="36" />
          <b :title="user.username">{{ user.username }}</b>
          <button
            v-if="favoritesStatus.error" type="button" class="ui-btn small ghost icon" title="同步失败"
            aria-label="同步失败" @click="fm('retryFavorites')"
          ><Icon name="refresh" :size="16" /></button>
        </template>
        <template v-else>
          登录后与网页和 App 同步
          <button
            type="button" class="ui-btn small" :disabled="!mainApi" :title="!mainApi ? '当前服务器未开放账号登录' : undefined"
            @click="signingIn = true"
          >登录</button>
        </template>
      </div>
    </header>

    <div v-if="!recent && favoritesStatus.source === 'account' && localFavoriteCount" class="local">
      <div>
        本机还有 <span class="numbers">{{ formatNumber(localFavoriteCount) }}</span> 首没登录时收藏的歌
        <p v-if="skipped">其中 <span class="numbers">{{ skipped }}</span> 首已下架或曲库里查不到，没有合并。</p>
      </div>
      <button type="button" class="ui-btn small" :disabled="merging || !favoritesStatus.loaded" @click="mergeFavorites">合并到账号</button>
      <button type="button" class="ui-btn small ghost" :disabled="merging" @click="clearLocal = true">清空本机收藏</button>
    </div>

    <template v-if="!recent">
      <div v-if="favoriteError" class="failure" role="alert">
        {{ favoriteError }}<button type="button" class="ui-btn small" @click="fm('retryFavorites')">重试</button>
      </div>
      <LoadState v-if="!favoritesStatus.loaded && !favoriteError" text="正在读取收藏" />
      <TrackList
        v-else-if="favoritesStatus.loaded && favorites.length" :items="favorites" label="收藏曲目"
        :queue-items="favoriteQueue" :removed-menu="removedMenu"
      />
      <LoadState
        v-else-if="favoritesStatus.loaded" text="还没有收藏" hint="点击曲目旁的星标，收藏你喜欢的演唱。"
        action="浏览曲库" @action="openRadioTab('songs')"
      />
    </template>
    <template v-else>
      <p v-if="data && !data.historyEnabled" class="paused">已暂停记录</p>
      <LoadState v-if="recentError" error text="最近播放加载失败" action="重试" @action="retryRecent" />
      <TrackSkeleton v-else-if="loadingRecent" />
      <LoadState v-else-if="!groups.length" text="还没有播放记录" />
      <template v-if="!loadingRecent">
        <section v-for="group in groups" :key="group.day">
          <h3 class="ui-label numbers">{{ group.label }}<small class="numbers">{{ group.items.length }} 首</small></h3>
          <TrackList :items="group.items" :label="group.label + '播放的曲目'" :queue-items="recentQueue" :extra-menu="extraMenu" />
        </section>
      </template>
    </template>

    <AccountDialog v-if="signingIn && mainApi" :main-api="mainApi" start="login" @close="signingIn = false" @done="signedIn" />
    <Modal v-if="confirmingFor !== null" heading title="清空最近播放？" @close="confirmingFor = null">
      <div class="confirm">
        <button type="button" class="ui-btn" @click="confirmingFor = null">取消</button>
        <button type="button" class="ui-btn primary" :disabled="saving" @click="clearHistory">清空</button>
      </div>
    </Modal>
    <Modal v-if="clearLocal" heading title="清空本机收藏？" @close="clearLocal = false">
      <p>将删除本机 <span class="numbers">{{ formatNumber(localFavoriteCount) }}</span> 首没登录时收藏的歌。</p>
      <div class="confirm">
        <button type="button" class="ui-btn" @click="clearLocal = false">取消</button>
        <button type="button" class="ui-btn primary" @click="clearGuestFavorites">清空</button>
      </div>
    </Modal>
  </section>
</template>

<style scoped>
.mine { display: flex; flex-direction: column; gap: 16px; }
.account, .local, .tools, .play, .toggle, .failure, .confirm { display: flex; align-items: center; gap: 8px; }
.account, .local, .toggle, .paused { font: 600 var(--fs-body) var(--font); color: var(--ink-2); }
.tools { white-space: nowrap; }
.numbers { font-family: var(--font-latin); font-variant-numeric: tabular-nums; }
.count { margin: 0 6px 0 2px; font-size: var(--fs-number); font-weight: 800; color: var(--coral-ink); }
.account { margin-left: auto; min-width: 0; font-size: var(--fs-label); }
.avatar { flex: none; width: 36px; height: 36px; border-radius: 50%; }
.account b { overflow: hidden; text-overflow: ellipsis; font-size: var(--fs-body); color: var(--ink); }
.local { padding: 10px 12px; background: var(--c-100); border-radius: var(--radius-m); }
.local > div { margin-right: auto; }
.local p, .paused { margin: 0; color: var(--ink-3); }
.play { gap: 4px; margin-left: 4px; }
.ui-btn.icon, .ui-btn.shuffle { flex: none; padding: 0; width: 28px; }
.ui-btn.shuffle { width: 36px; }
.down { transform: rotate(180deg); }
.failure { color: var(--coral-ink); font: 700 var(--fs-body) var(--font); }
h3.ui-label { font-size: var(--fs-strong); margin: 0 0 6px; }
.confirm { justify-content: flex-end; margin-top: 14px; }
</style>
