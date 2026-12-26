<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { usePageActive } from "../composables/usePageActive";
import { getCharacter } from "../characters";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { PANEL_SIZES, settings } from "../stores/settings";
import { largestPanelSize } from "./panelFit";
import { adminStatus, autostartStatus, canStretchPanel, copyText, exportLog, isTauri, openAboutLink, setDockIconVisibility, setHotkey, setTrayIconVisibility, setAutostart, setRunAsAdmin, type AdminStatus, type AutostartStatus, type HotkeySlot } from "../composables/tauri";
import { emoteKeysLabel, emoteModsOf, setEmoteKeys, shortcutLabel, shortcutOf } from "../desktop/bossKey";
import { status, saveCode, activeAccount, setAccount, refreshAccount, serverPackBase, collection } from "../stores/player";
import { Api, type ServerInfo } from "../net/api";
import { MainAccountApi } from "../net/mainAccount";
import { toHttpBase } from "../net/protocol";
import { accountLoginTrusted } from "../net/trust";
import AccountDialog from "./AccountDialog.vue";
import ReminderDialog from "./ReminderDialog.vue";
import Modal from "../ui/Modal.vue";
import { checkState, ensureShellInfo, lookForUpdate, openUpdateDialog, shellInfo, updateOffer, updateReady } from "../stores/update";
import { APP_VERSION } from "../version";
import { counter } from "../stores/counter";
import RangeInput from "../ui/RangeInput.vue";
import Icon from "../ui/Icon.vue";
import PetBust from "./PetBust.vue";
import AsasfansPromo from "./AsasfansPromo.vue";
import FeedbackDialog from "./FeedbackDialog.vue";
import TapHeatmap from "./TapHeatmap.vue";
import PanelStretchDialog from "./PanelStretchDialog.vue";
import LegalDoc from "./LegalDoc.vue";
import { DOC_TITLES, type DocName } from "../legal";
import { STANDALONE } from "../edition";
import { currentTheme, themeUnlocks } from "../stores/uiTheme";
import { AULOS_THEME_SKINS, CIRCUS_THEME_SKINS, type UiTheme } from "../uiTheme";
import { ownsCharacter } from "../items";

const emit = defineEmits<{ resetPet: [] }>();
const notice = ref("");

// The account row is always shown; signing in needs a server connected to the account service.
// A server or account service off the official origin looks like a server without account login.
const info = ref<ServerInfo | null>(null);
async function loadInfo() {
  const server = toHttpBase(settings.serverUrl);
  info.value = null;
  try {
    const result = await new Api(() => server, () => saveCode.value).info();
    if (server !== toHttpBase(settings.serverUrl)) return;
    info.value = accountLoginTrusted(server, result.mainApi) ? result : { ...result, accountLogin: false, mainApi: null };
    const packBase = typeof result.packBase === "string" ? result.packBase.trim() : "";
    serverPackBase.value = packBase || null;
  } catch { /* offline: sign-in shows once the server answers */ }
}
// The standalone edition has no account row and no server to ask.
onMounted(() => { if (!STANDALONE) { void loadInfo(); void refreshAccount(); void ensureShellInfo(); } });
watch(() => settings.serverUrl, () => { if (!STANDALONE) void loadInfo(); });
const signedIn = computed(() => activeAccount());
const dialog = ref<"login" | "register" | null>(null);
function accountDone(message: string) {
  dialog.value = null;
  notice.value = message;
}
async function signOut() {
  const session = signedIn.value;
  if (!session) return;
  const mainApi = info.value?.mainApi;
  if (mainApi && accountLoginTrusted(session.server, mainApi)) await new MainAccountApi(mainApi).revoke(session.token).catch(() => {});
  await setAccount(null);
  notice.value = "已退出登录";
}

const REPO = "https://github.com/Asasfans-Next/AsoulTappo";
const SPACE = "https://space.bilibili.com/107261543";
const MAIL = "len5010@qq.com";
const GROUP = "1106311431";
/** The standalone edition's sponsor row; the online edition has it in the promo dialog (AsasfansPromo.vue). Listed in ABOUT_LINKS. */
const SPONSOR = "https://len5010.me/sponsor/";
const contactOpen = ref(false);
const promoOpen = ref(false);
/** The tap heatmap behind the 累计敲击 key (not in the standalone edition, which has no server). */
const heatmapOpen = ref(false);
/**
 * The panel's size while its slider is held: the window and the page under the pointer change with the setting, so it
 * is set when the slider is let go.
 */
const panelDraft = ref(settings.panelSize);
watch(() => settings.panelSize, (v) => { panelDraft.value = v; });
/**
 * The largest size the panel's monitor can show (panelFit.ts): larger ones come out the same, so the slider stops
 * there. A larger saved size stays saved and shows as this one; every size until the monitor is known.
 */
const panelMax = ref<number>(PANEL_SIZES[1]);
const panelShown = computed({
  get: () => Math.min(panelDraft.value, panelMax.value),
  set: (v: number) => { panelDraft.value = v; },
});
async function measurePanelMax() {
  try {
    const m = await currentMonitor();
    if (m) panelMax.value = largestPanelSize(m.workArea.size.width, m.workArea.size.height, m.scaleFactor, panelPageNow());
  } catch {
    // The slider keeps every size.
  }
}
/** The page the panel is laid out at: the size it was stretched to, its proportions unlocked, else its own. */
const panelPageNow = (): [number, number] => (settings.panelFree ? [settings.panelPageW, settings.panelPageH] : [1000, 720]);
/**
 * The lock by 面板大小: unlocking the panel's proportions (its window then stretched by its edges) asks first, with a
 * warning (PanelStretchDialog); locking them again puts the page back to 1000×720 at once. The key is there only on a
 * shell that can do it (`canStretchPanel`).
 */
const stretchable = ref(false);
const stretchAsk = ref(false);
function toggleStretch() {
  if (settings.panelFree) settings.panelFree = false;
  else stretchAsk.value = true;
}
function changeDockIcon(event: Event) {
  const visible = (event.currentTarget as HTMLInputElement).checked;
  settings.showDockIcon = visible;
  void setDockIconVisibility(visible, true);
}
function changeTrayIcon(event: Event) {
  const visible = (event.currentTarget as HTMLInputElement).checked;
  settings.showTrayIcon = visible;
  void setTrayIconVisibility(visible);
}
function unlockStretch() {
  stretchAsk.value = false;
  settings.panelFree = true;
}
/** Measured again once the panel has stopped moving or resizing: it may be on another monitor. */
let panelMeasureTimer: ReturnType<typeof setTimeout> | undefined;
const remeasurePanel = () => {
  clearTimeout(panelMeasureTimer);
  panelMeasureTimer = setTimeout(() => void measurePanelMax(), 300);
};
watch(() => [settings.panelFree, settings.panelPageW, settings.panelPageH], remeasurePanel);
const panelWatchStops: (() => void)[] = [];
let settingsUnmounted = false;
onMounted(() => {
  if (!isTauri) return;
  void measurePanelMax();
  void canStretchPanel().then((can) => { stretchable.value = can; });
  const win = getCurrentWindow();
  for (const listen of [win.onMoved(remeasurePanel), win.onResized(remeasurePanel)]) {
    void listen.then((stop) => (settingsUnmounted ? stop() : panelWatchStops.push(stop))).catch(() => {});
  }
});
onBeforeUnmount(() => {
  settingsUnmounted = true;
  clearTimeout(panelMeasureTimer);
  for (const stop of panelWatchStops.splice(0)) stop();
});
/** The health reminders' own dialog; the row's key says how many are on. */
const tipsOpen = ref(false);
/** The looks, each a swatch of its sidebar; the one drawn is ringed. A locked look shows the skins that unlock it, the
 *  ones owned lit (Aulos: all three Aulos skins; 好戏开场: all three 好戏开场 skins). The dark look is open to everyone. */
type ThemeTile = { id: UiTheme; label: string; open: boolean; series: string; keys: { name: string; src?: string; own: boolean }[] };
const lockedTile = (id: "aulos" | "circus", label: string, series: string, skins: readonly string[]): ThemeTile => ({
  id, label, series, open: themeUnlocks.value[id],
  keys: themeUnlocks.value[id] ? [] : skins.map((name) => ({ name, src: getCharacter(name)?.bg, own: ownsCharacter(name, collection.owned) })),
});
const themes = computed<ThemeTile[]>(() => [
  { id: "default", label: "默认", open: true, series: "", keys: [] },
  { id: "dark", label: "暗色", open: true, series: "", keys: [] },
  lockedTile("aulos", "Aulos", "Aulos", AULOS_THEME_SKINS),
  lockedTile("circus", "好戏开场", "好戏开场", CIRCUS_THEME_SKINS),
]);
const pickTheme = (theme: UiTheme) => { settings.theme = theme; };
const tipsLabel = computed(() => {
  if (!settings.healthTips) return "已关闭";
  const on = settings.reminders.filter((r) => r.on).length + [settings.tipGreet, settings.tipLunch, settings.tipNight].filter(Boolean).length;
  return `开启 ${on} 项`;
});
function openPromo() {
  promoOpen.value = true;
  settings.promoSeen = true;
}
/** The legal text open for reading again. */
const legalOpen = ref<DocName | null>(null);
/** Which contact was just copied. */
const copied = ref<"" | "mail" | "group">("");
async function copyMail() {
  try { await copyText(MAIL); copied.value = "mail"; } catch { openAboutLink(`mailto:${MAIL}`); }
}
async function copyGroup() {
  try { await copyText(GROUP); copied.value = "group"; } catch { /* the number stays on screen */ }
}
const version = APP_VERSION;
const shellTag = computed(() =>
  !STANDALONE && shellInfo.value?.shellVersion && shellInfo.value.shellVersion !== version
    ? shellInfo.value.shellVersion
    : "",
);
const checkNote = computed(() => (checkState.value === "latest" ? "已是最新" : checkState.value === "failed" ? "检查失败" : ""));
const portrait = computed(() => getCharacter(settings.character)?.bg);

// The hide key, the click-through key and the monitor key: a key waits for the next shortcut pressed; Escape leaves it
// as it was.
const IS_MAC = /Mac/i.test(navigator.userAgent);
const HOTKEYS: { slot: HotkeySlot; label: string; key: "bossKey" | "clickThroughKey" | "monitorKey" }[] = [
  { slot: "click-through", label: "点击穿透热键", key: "clickThroughKey" },
  { slot: "hide", label: "隐藏热键", key: "bossKey" },
  { slot: "next-monitor", label: "切换屏幕热键", key: "monitorKey" },
];
// The emote keys are one row: a press on any digit gives their modifiers, and 1 to 8 follow.
const recording = ref<HotkeySlot | "emotes" | null>(null);
const keyNote = ref<Partial<Record<HotkeySlot | "emotes", string>>>({});
const refusal = (e: unknown) => (String(e) === "taken" ? "和另一个热键重复" : "无法使用");
async function saveKey(slot: HotkeySlot, keys: string) {
  recording.value = null;
  const key = HOTKEYS.find((h) => h.slot === slot)!.key;
  try {
    await setHotkey(slot, keys);
    settings[key] = keys;
    keyNote.value = { ...keyNote.value, [slot]: "" };
  } catch (e) {
    keyNote.value = { ...keyNote.value, [slot]: refusal(e) };
    await setHotkey(slot, settings[key]).catch(() => {});
  }
}
async function saveEmoteKey(mods: string) {
  recording.value = null;
  try {
    await setEmoteKeys(mods, setHotkey);
    settings.emoteKey = mods;
    keyNote.value = { ...keyNote.value, emotes: "" };
  } catch (e) {
    keyNote.value = { ...keyNote.value, emotes: refusal(e) };
    await setEmoteKeys(settings.emoteKey, setHotkey).catch(() => {});
  }
}
function onRecordKey(e: KeyboardEvent) {
  e.preventDefault();
  e.stopPropagation();
  const slot = recording.value;
  if (!slot) return;
  if (e.code === "Escape") { recording.value = null; return; }
  if (slot === "emotes") {
    const mods = emoteModsOf(e);
    if (mods) void saveEmoteKey(mods);
    return;
  }
  const keys = shortcutOf(e);
  if (keys) void saveKey(slot, keys);
}
watch(recording, (slot) => {
  window.removeEventListener("keydown", onRecordKey, true);
  if (slot) { keyNote.value = { ...keyNote.value, [slot]: "" }; window.addEventListener("keydown", onRecordKey, true); }
});

// Every row is one height and a group's title with the gap above it takes one row's height too, so the rows of the two
// columns line up. 桌宠表现 and 窗口设置 head the columns; on macOS they are as long, so 联机 and 关于 start level and
// both columns are as long too. Windows has one more row on the right (以管理员身份启动), and the shorter column's last
// group keeps the blank under its rows. A setting that only matters with a switch on sits in that switch's row. The
// tomato timer's lengths and switches live on its own page.
type Group = "pet" | "window" | "online" | "sound" | "about";
// The standalone edition has no online group.
const COLUMNS: Group[][] = STANDALONE ? [["pet", "sound"], ["window", "about"]] : [["pet", "online", "sound"], ["window", "about"]];
/** Turned away from (KeepAlive keeps the page), it no longer waits for a key: the other pages get theirs back. */
function stopRecording() {
  recording.value = null;
  window.removeEventListener("keydown", onRecordKey, true);
}
onDeactivated(stopRecording);
onBeforeUnmount(stopRecording);

// Start at login. The system holds the state; a failed change shows what the system says now.
const autostart = ref<AutostartStatus | null>(null);
const autostartBusy = ref(false);
const refreshAutostart = async () => { autostart.value = await autostartStatus(); };
// Also read back when the panel comes to the front, after a change in System Settings or Task Manager.
const pageActive = usePageActive();
watch(pageActive, (active, _, onCleanup) => {
  if (!active) return;
  void refreshAutostart();
  window.addEventListener("focus", refreshAutostart);
  onCleanup(() => window.removeEventListener("focus", refreshAutostart));
}, { immediate: true });
async function toggleAutostart(e: Event) {
  const input = e.target as HTMLInputElement;
  autostartBusy.value = true;
  try {
    autostart.value = await setAutostart(input.checked);
  } catch {
    await refreshAutostart();
    input.checked = autostart.value?.enabled ?? false;
  } finally {
    autostartBusy.value = false;
  }
}

// Windows: start as administrator, so games run as administrator still reach the pet.
const admin = ref<AdminStatus | null>(null);
const adminBusy = ref(false);
onMounted(async () => { admin.value = await adminStatus(); });
// No note under the switch: a cancelled or failed change just flips it back.
async function toggleAdmin(e: Event) {
  const input = e.target as HTMLInputElement;
  const want = input.checked;
  adminBusy.value = true;
  try {
    const result = await setRunAsAdmin(want);
    if (result !== "restarting" && admin.value) admin.value = { ...admin.value, runAsAdmin: want };
  } catch {
    input.checked = !want;
  } finally {
    adminBusy.value = false;
  }
}

/** The feedback dialog, and the row's word once one was sent. */
const feedbackOpen = ref(false);
const feedbackNote = ref("");
function feedbackSent() {
  feedbackOpen.value = false;
  feedbackNote.value = "已发送";
}

const logNote = ref("");
const exporting = ref(false);
async function exportLogFile() {
  exporting.value = true;
  logNote.value = "";
  try {
    logNote.value = (await exportLog()).desktop ? "已导出到桌面" : "已导出";
  } catch {
    logNote.value = "导出失败";
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <div class="settings">
    <section class="profile ui-frame" data-rise>
      <span class="portrait" aria-hidden="true"><PetBust v-if="portrait" class="bust" :src="portrait" /></span>
      <label class="nick">
        <span>昵称</span>
        <input v-model.trim="settings.nick" class="ui-input" maxlength="24" placeholder="匿名小面包" />
      </label>
      <div class="stats">
        <!-- The standalone edition counts taps on this device only; the rest is the server's, the heatmap too. -->
        <span v-if="STANDALONE"><b>{{ counter.total.toLocaleString("en-US") }}</b>累计敲击</span>
        <button v-else type="button" class="ui-btn tap-key" aria-haspopup="dialog" @click="heatmapOpen = true">
          <b>{{ counter.total.toLocaleString("en-US") }}</b>
          <small>累计敲击<Icon name="grid" :size="11" /></small>
        </button>
        <span v-if="STANDALONE"><b>{{ counter.today.toLocaleString("en-US") }}</b>今日敲击</span>
        <template v-else>
          <span><b>{{ status?.totals.activeMinutes ?? "-" }}</b>活跃分钟</span>
          <span><b>{{ status?.resonance.total ?? "-" }}</b>已共鸣</span>
          <span><b>{{ status ? `${status.totals.owned}/${status.totals.items}` : "-" }}</b>收集进度</span>
        </template>
      </div>
    </section>

    <section v-if="!STANDALONE" data-rise>
      <h4 class="ui-label"><span>账号</span></h4>
      <div class="ui-group ui-frame">
        <div class="ui-row">
          <span>Asasfans 账号</span>
          <span v-if="signedIn" class="who">
            <b>{{ signedIn.user.username }}</b>
            <small v-if="signedIn.user.email">{{ signedIn.user.email }}</small>
          </span>
          <span v-else class="who">
            <small>未登录</small>
            <small v-if="!info?.accountLogin">{{ info ? "当前服务器未开放账号登录" : "连接服务器后可登录" }}</small>
          </span>
          <span v-if="signedIn" class="acts"><button class="ui-btn" type="button" @click="signOut">退出登录</button></span>
          <span v-else-if="info?.accountLogin" class="acts">
            <button class="ui-btn primary" type="button" @click="dialog = 'login'">登录</button>
            <button class="ui-btn" type="button" @click="dialog = 'register'">注册</button>
          </span>
        </div>
        <p v-if="notice" role="status" class="note">{{ notice }}</p>
      </div>
      <AccountDialog v-if="dialog && info?.mainApi" :main-api="info.mainApi" :start="dialog" @close="dialog = null" @done="accountDone" />
    </section>

    <section data-rise>
      <h4 class="ui-label"><span>主题</span></h4>
      <div class="themes" role="radiogroup" aria-label="主题">
        <button
          v-for="t in themes" :key="t.id" type="button" role="radio" class="theme ui-tile"
          :class="{ picked: t.id === currentTheme(), shut: !t.open }" :aria-checked="t.id === currentTheme()"
          :aria-disabled="!t.open || undefined" :title="t.open ? undefined : `集齐三款${t.series}皮肤解锁`" @click="t.open && pickTheme(t.id)"
        >
          <span class="ui-well look" :class="t.id">
            <span v-if="t.id === 'circus'" class="logo circus-logo" aria-hidden="true"></span>
            <span v-else class="logo" aria-hidden="true"><span class="mark"></span><span class="word">TAPPO</span></span>
            <span v-if="!t.open" class="lock"><Icon name="lock" :size="13" /></span>
          </span>
          <span class="foot">
            <b class="ui-tile-name">{{ t.label }}</b>
            <span v-if="t.keys.length" class="keys" :aria-label="`${t.series} 皮肤 ${t.keys.filter((k) => k.own).length}/${t.keys.length}`">
              <span v-for="k in t.keys" :key="k.name" class="key" :class="{ own: k.own }"><PetBust v-if="k.src" class="head" :src="k.src" /></span>
            </span>
          </span>
        </button>
      </div>
    </section>

    <div class="columns">
      <div v-for="(column, ci) in COLUMNS" :key="ci" class="column">
        <template v-for="group in column" :key="group">
          <section v-if="group === 'pet'" data-rise>
            <h4 class="ui-label"><span>桌宠表现</span></h4>
            <div class="ui-group ui-frame">
              <label class="ui-row">
                <span>桌宠大小</span>
                <span class="ui-ctl">
                  <RangeInput v-model="settings.scale" :min="0.5" :max="2" :step="0.1" />
                  <b class="ui-val">×{{ settings.scale.toFixed(1) }}</b>
                </span>
              </label>
              <label class="ui-row">
                <span>桌宠不透明度</span>
                <span class="ui-ctl">
                  <RangeInput v-model="settings.petOpacity" :min="0.3" :max="1" :step="0.05" />
                  <b class="ui-val">{{ Math.round(settings.petOpacity * 100) }}%</b>
                </span>
              </label>
              <label class="ui-row">
                <span>表情停留时间</span>
                <span class="ui-ctl">
                  <RangeInput v-model="settings.emoteHoldMs" :min="1200" :max="6000" :step="100" />
                  <b class="ui-val">{{ (settings.emoteHoldMs / 1000).toFixed(1) }} 秒</b>
                </span>
              </label>
              <div class="ui-row">
                <label for="set-follow">鼠标爪跟随光标</label>
                <span class="version-side">
                  <span v-if="settings.mouseFollow" class="ui-ctl beside-switch" title="跟随灵敏度">
                    <RangeInput v-model="settings.mouseSensitivity" :min="0.1" :max="1" :step="0.05" aria-label="跟随灵敏度" />
                    <b class="ui-val">{{ settings.mouseSensitivity.toFixed(2) }}</b>
                  </span>
                  <input id="set-follow" v-model="settings.mouseFollow" class="ui-switch" type="checkbox" />
                </span>
              </div>
              <div class="ui-row">
                <span>桌宠位置</span>
                <button type="button" class="ui-btn small" @click="emit('resetPet')">放回右下角</button>
              </div>
              <div class="ui-row">
                <label for="set-bar-follow">任务栏跟随桌宠大小</label>
                <span class="version-side">
                  <span v-if="!settings.barFollow" class="ui-ctl beside-switch" title="任务栏大小">
                    <RangeInput v-model="settings.barScale" :min="0.6" :max="1.5" :step="0.1" aria-label="任务栏大小" />
                    <b class="ui-val">×{{ settings.barScale.toFixed(1) }}</b>
                  </span>
                  <input id="set-bar-follow" v-model="settings.barFollow" class="ui-switch" type="checkbox" />
                </span>
              </div>
              <label class="ui-row">
                <span>收起任务栏</span>
                <input v-model="settings.barFolded" class="ui-switch" type="checkbox" />
              </label>
              <label v-if="!STANDALONE" class="ui-row">
                <span>显示敲击碎片</span>
                <input v-model="settings.shardPop" class="ui-switch" type="checkbox" />
              </label>
              <div class="ui-row">
                <span>健康提醒</span>
                <button type="button" class="ui-btn small" @click="tipsOpen = true">{{ tipsLabel }}</button>
              </div>
            </div>
          </section>

          <section v-else-if="group === 'window'" data-rise>
            <h4 class="ui-label"><span>窗口设置</span></h4>
            <div class="ui-group ui-frame">
              <label v-if="isTauri" class="ui-row">
                <span>面板大小</span>
                <span class="ui-ctl">
                  <RangeInput v-model="panelShown" :min="PANEL_SIZES[0]" :max="panelMax" :step="0.1" @change="settings.panelSize = panelDraft" />
                  <b class="ui-val">×{{ panelShown.toFixed(1) }}</b>
                  <button
                    v-if="stretchable" type="button" class="ui-btn small stretch-key"
                    :aria-pressed="settings.panelFree" :aria-label="settings.panelFree ? '锁定面板比例' : '解锁面板比例'"
                    :title="settings.panelFree ? '比例已解锁' : '比例已锁定'" @click="toggleStretch"
                  >
                    <Icon :name="settings.panelFree ? 'unlock' : 'lock'" :size="14" />
                  </button>
                </span>
              </label>
              <label class="ui-row">
                <span>桌宠置顶</span>
                <input v-model="settings.alwaysOnTop" class="ui-switch" type="checkbox" />
              </label>
              <label class="ui-row">
                <span>点击穿透</span>
                <input v-model="settings.clickThrough" class="ui-switch" type="checkbox" />
              </label>
              <div v-for="h in HOTKEYS" :key="h.slot" class="ui-row">
                <span>{{ h.label }}</span>
                <span class="version-side">
                  <small v-if="keyNote[h.slot]" role="status" class="check-note">{{ keyNote[h.slot] }}</small>
                  <button v-if="settings[h.key] && recording !== h.slot" type="button" class="ui-btn small" @click="saveKey(h.slot, '')">清除</button>
                  <button
                    type="button" class="ui-btn small" :class="{ primary: recording === h.slot }"
                    @click="recording = recording === h.slot ? null : h.slot"
                  >
                    {{ recording === h.slot ? "按下组合键" : settings[h.key] ? shortcutLabel(settings[h.key], IS_MAC) : "未设置" }}
                  </button>
                </span>
              </div>
              <div class="ui-row">
                <span>表情热键</span>
                <span class="version-side">
                  <small v-if="keyNote.emotes" role="status" class="check-note">{{ keyNote.emotes }}</small>
                  <button v-if="settings.emoteKey && recording !== 'emotes'" type="button" class="ui-btn small" @click="saveEmoteKey('')">清除</button>
                  <button
                    type="button" class="ui-btn small" :class="{ primary: recording === 'emotes' }"
                    @click="recording = recording === 'emotes' ? null : 'emotes'"
                  >
                    {{ recording === "emotes" ? "按下组合键加数字" : settings.emoteKey ? emoteKeysLabel(settings.emoteKey, IS_MAC) : "未设置" }}
                  </button>
                </span>
              </div>
              <div class="ui-row">
                <label for="set-capture">采集窗口</label>
                <span class="version-side">
                  <input v-if="settings.captureOpen" v-model="settings.captureBg" class="swatch" type="color" title="采集背景色" aria-label="采集背景色" />
                  <input id="set-capture" v-model="settings.captureOpen" class="ui-switch" type="checkbox" />
                </span>
              </div>
              <label v-if="isTauri && IS_MAC" class="ui-row">
                <span>显示托盘图标</span>
                <input :checked="settings.showTrayIcon" class="ui-switch" type="checkbox" @change="changeTrayIcon" />
              </label>
              <label v-if="isTauri && IS_MAC" class="ui-row">
                <span>显示程序坞图标</span>
                <input :checked="settings.showDockIcon" class="ui-switch" type="checkbox" @change="changeDockIcon" />
              </label>
              <label v-if="autostart?.supported" class="ui-row">
                <span>开机自启动</span>
                <span class="version-side">
                  <small v-if="autostart.needsMove" class="check-note">先移到应用程序文件夹</small>
                  <input
                    class="ui-switch" type="checkbox" :checked="autostart.enabled"
                    :disabled="autostartBusy || (autostart.needsMove && !autostart.enabled)" @change="toggleAutostart"
                  />
                </span>
              </label>
              <label v-if="admin?.supported" class="ui-row">
                <span>以管理员身份启动</span>
                <input
                  class="ui-switch" type="checkbox" :checked="admin.runAsAdmin"
                  :disabled="adminBusy || (!admin.canElevate && !admin.elevated)" @change="toggleAdmin"
                />
              </label>
            </div>
          </section>

          <section v-else-if="group === 'online'" data-rise>
            <h4 class="ui-label"><span>联机</span></h4>
            <div class="ui-group ui-frame">
              <label class="ui-row" :class="{ off: !settings.showNames }" :title="settings.showNames ? undefined : '联机页的伙伴名字设为不显示，铭牌一起隐藏'">
                <span>显示伙伴铭牌</span>
                <input v-model="settings.showPlates" class="ui-switch" type="checkbox" :disabled="!settings.showNames" />
              </label>
              <label class="ui-row">
                <span>猜拳免打扰</span>
                <input v-model="settings.duelDnd" class="ui-switch" type="checkbox" />
              </label>
              <label class="ui-row">
                <span>上收藏榜</span>
                <input v-model="settings.onBoard" class="ui-switch" type="checkbox" />
              </label>
            </div>
          </section>

          <section v-else-if="group === 'sound'" data-rise>
            <h4 class="ui-label"><span>声音</span></h4>
            <div class="ui-group ui-frame">
              <label class="ui-row">
                <span>播放卡面音频</span>
                <input v-model="settings.cardAudio" class="ui-switch" type="checkbox" />
              </label>
              <label class="ui-row">
                <span>界面音效</span>
                <input v-model="settings.sfx" class="ui-switch" type="checkbox" />
              </label>
              <label class="ui-row">
                <span>音量</span>
                <span class="ui-ctl">
                  <RangeInput v-model="settings.volume" :min="0" :max="1" :step="0.05" />
                  <b class="ui-val">{{ Math.round(settings.volume * 100) }}%</b>
                </span>
              </label>
            </div>
          </section>

          <section v-else data-rise>
            <h4 class="ui-label"><span>关于</span></h4>
            <div class="ui-group ui-frame">
              <div class="ui-row">
                <span>版本</span>
                <span class="version-side">
                  <small v-if="checkNote && !STANDALONE" role="status" class="check-note">{{ checkNote }}</small>
                  <b class="version">{{ version }}<template v-if="STANDALONE"> 单机版</template><small v-if="shellTag" class="shell-ver">（壳 {{ shellTag }}）</small></b>
                  <template v-if="!STANDALONE">
                    <button v-if="updateOffer" type="button" class="ui-btn small about-key primary" @click="openUpdateDialog">
                      {{ updateReady ? "重启更新" : "更新" }}
                    </button>
                    <button
                      v-else type="button" class="ui-btn small about-key" :disabled="checkState === 'checking'"
                      @click="lookForUpdate(true)"
                    >{{ checkState === "checking" ? "检查中" : "检查更新" }}</button>
                  </template>
                </span>
              </div>
              <div v-if="isTauri" class="ui-row">
                <span>运行日志</span>
                <span class="version-side">
                  <small v-if="logNote" role="status" class="check-note">{{ logNote }}</small>
                  <button type="button" class="ui-btn small about-key" :disabled="exporting" @click="exportLogFile">导出</button>
                </span>
              </div>
              <div v-if="!STANDALONE" class="ui-row">
                <span>意见反馈</span>
                <span class="version-side">
                  <small v-if="feedbackNote" role="status" class="check-note">{{ feedbackNote }}</small>
                  <button type="button" class="ui-btn small about-key" @click="feedbackNote = ''; feedbackOpen = true">写反馈</button>
                </span>
              </div>
              <div class="ui-row">
                <span>项目主页</span>
                <button type="button" class="ui-btn small about-key" @click="openAboutLink(REPO)">GitHub</button>
              </div>
              <div v-if="!STANDALONE" class="ui-row">
                <span>协议与隐私</span>
                <span class="version-side">
                  <button type="button" class="ui-btn small about-key" @click="legalOpen = 'terms'">用户协议</button>
                  <button type="button" class="ui-btn small about-key" @click="legalOpen = 'privacy'">隐私政策</button>
                </span>
              </div>
              <div class="ui-row">
                <span>作者</span>
                <button type="button" class="ui-btn small about-key" @click="copied = ''; contactOpen = true">联系作者</button>
              </div>
              <div v-if="STANDALONE" class="ui-row">
                <span>赞助</span>
                <button type="button" class="ui-btn small" @click="openAboutLink(SPONSOR)">支持</button>
              </div>
              <div v-else class="ui-row promo-row">
                <span>神秘按钮</span>
                <button
                  type="button" class="ui-btn small about-key primary promo-key" :class="{ wiggle: !settings.promoSeen && pageActive }"
                  @click="openPromo"
                >
                  <Icon name="spark" :size="15" /><span>点我试试</span>
                </button>
              </div>
            </div>
          </section>
        </template>
      </div>
    </div>

    <Modal v-if="legalOpen" :title="DOC_TITLES[legalOpen]" heading wide @close="legalOpen = null">
      <LegalDoc :doc="legalOpen" />
    </Modal>
    <ReminderDialog v-if="tipsOpen" @close="tipsOpen = false" />
    <TapHeatmap v-if="heatmapOpen && !STANDALONE" @close="heatmapOpen = false" />
    <FeedbackDialog v-if="feedbackOpen" @close="feedbackOpen = false" @sent="feedbackSent" />
    <PanelStretchDialog v-if="stretchAsk" @close="stretchAsk = false" @confirm="unlockStretch" />
    <Modal v-if="promoOpen" title="Asasfans" heading @close="promoOpen = false">
      <AsasfansPromo />
    </Modal>
    <Modal v-if="contactOpen" title="联系作者" heading @close="contactOpen = false">
      <div class="contact">
        <button type="button" class="way ui-frame" @click="openAboutLink(SPACE)">
          <b>哔哩哔哩</b>
          <span>space.bilibili.com/107261543</span>
          <small>打开个人空间</small>
        </button>
        <button type="button" class="way ui-frame" @click="copyMail">
          <b>QQ 邮箱</b>
          <span>{{ MAIL }}</span>
          <small>{{ copied === "mail" ? "已复制" : "点击复制" }}</small>
        </button>
        <button type="button" class="way wide ui-frame" @click="copyGroup">
          <b>QQ 群</b>
          <span>{{ GROUP }}</span>
          <small>{{ copied === "group" ? "已复制" : "点击复制" }}</small>
        </button>
      </div>
    </Modal>
  </div>
</template>

<style scoped>
/* The lock by 面板大小: an icon key, lit while the panel's proportions are unlocked. */
.stretch-key {
  flex: none;
  width: 28px;
  padding: 0;
  justify-content: center;
}
.settings {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.settings > * {
  flex: none;
}
.who {
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.who b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.who small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-3);
}
.acts {
  flex: none;
  display: flex;
  gap: 6px;
}
.who {
  flex: 1;
}
/* The mystery key's row: a faint coral wash sets it apart from the white rows. */
.ui-row.promo-row {
  background: var(--c-50);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
/* Until it has been opened once, the sparkle twinkles every 8 seconds: it swells with a quarter turn and settles. */
.promo-key.wiggle .icon {
  animation: twinkle 8s ease-in-out 2s infinite;
}
@keyframes twinkle {
  0%, 10%, 100% { scale: 1; rotate: 0deg; }
  3% { scale: 1.35; rotate: 45deg; }
  6% { scale: 0.85; rotate: 80deg; }
  8% { scale: 1.05; rotate: 90deg; }
}
/* Every key in 关于 is as wide as the mystery key (its sparkle and four characters), so their left edges line up. */
.about-key {
  min-width: calc(4em + 45px);
}
.version-side {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
}
/* The colour itself, the size of a switch. */
.swatch {
  appearance: none;
  flex: none;
  width: 42px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: none;
  overflow: hidden;
  cursor: pointer;
  box-shadow: 0 0 0 2px var(--c-200);
}
.swatch::-webkit-color-swatch-wrapper {
  padding: 0;
}
.swatch::-webkit-color-swatch {
  border: 0;
}
/* The looks: a swatch of each one's sidebar, its logo on its ground, which no look turns over. Fixed widths, so more
   looks line up after these. */
.themes {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
}
.theme {
  width: 168px;
}
.look {
  --well-ratio: 2.2;
  position: relative;
  padding: 0;
  border-radius: var(--radius-l);
  transition: transform var(--dur-base) var(--ease-spring), filter var(--dur-base);
}
.look.default {
  background: var(--grad-sky);
  --paper: 0;
}
:root[data-theme="circus"] .look.default {
  background: linear-gradient(180deg, #FFAD8A, #FC966E 30%);
}
.look.dark,
.look.aulos {
  background: linear-gradient(180deg, #1b1b1f, #111113 46%, #0d0d0f);
  --paper: 0;
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.06);
}
.look.circus {
  background: var(--theatre-cloth);
  --paper: 0;
}
.circus-logo {
  aspect-ratio: 2.009;
  width: 104px;
  background: url("../assets/brand/logo-circus.webp") center / contain no-repeat;
  filter: drop-shadow(0 1px 0 rgb(70 8 16 / 0.6));
}
.theme:not(.shut):hover .look {
  transform: translateY(-2px);
  filter: brightness(1.06);
}
.theme.picked .look {
  outline: 2px solid var(--pick-ring);
  outline-offset: 3px;
}
.theme:focus-visible {
  outline: none;
}
.theme:focus-visible .look {
  outline: 2px solid var(--ink);
  outline-offset: 3px;
}
:root[data-theme="circus"] .theme:focus-visible .look {
  outline-color: var(--focus);
}
.theme.shut {
  cursor: default;
}
.logo {
  width: 92px;
  display: flex;
  flex-direction: column;
}
.mark {
  width: 100%;
  aspect-ratio: 3.172;
  background: #fff;
  mask: url("../assets/brand/asoul-logo.svg") center / contain no-repeat;
  -webkit-mask: url("../assets/brand/asoul-logo.svg") center / contain no-repeat;
}
.aulos .mark {
  aspect-ratio: 3.861;
  background: linear-gradient(180deg, #fff 30%, #ffd2ae);
  mask-image: url("../assets/brand/aulos-logo.svg");
  -webkit-mask-image: url("../assets/brand/aulos-logo.svg");
}
.word {
  align-self: flex-end;
  margin: 4px -0.32em 0 0;
  font: 800 10px/1 var(--font-latin);
  letter-spacing: 0.32em;
  color: #fff;
}
.shut .logo {
  opacity: 0.38;
}
.lock {
  position: absolute;
  top: 8px;
  right: 8px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: rgb(255 255 255 / 0.14);
  color: #fff;
}
.foot {
  width: 100%;
  margin-top: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.foot .ui-tile-name {
  width: auto;
  margin: 0;
}
.shut .ui-tile-name {
  color: var(--ink-3);
}
.keys {
  display: flex;
  gap: 3px;
}
.key {
  position: relative;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--c-100);
  --paper: 1;
}
.key .head {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  filter: grayscale(1);
  opacity: 0.45;
}
.key.own {
  background: var(--c-500);
  --paper: 0;
}
.key.own .head {
  filter: none;
  opacity: 1;
}
.check-note {
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-3);
  white-space: nowrap;
}
.version {
  flex: none;
  white-space: nowrap;
  font-size: var(--fs-body);
  font-weight: 700;
  color: var(--ink-2);
}
.shell-ver {
  font-size: var(--fs-caption);
  font-weight: 600;
  color: var(--ink-3);
}
.note {
  margin: 0;
  padding: 8px 14px;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-2);
}
.contact {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  width: min(420px, 100%);
  margin: 0 auto;
  padding-bottom: 6px;
}
.way {
  --radius: var(--radius-key);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 16px;
  border: 0;
  background: var(--c-100);
  --paper: 1;
  font: inherit;
  text-align: left;
  color: var(--ink);
  cursor: pointer;
  transition: transform var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast);
}
.way.wide {
  grid-column: 1 / -1;
}
.way:hover {
  transform: translateY(-2px);
  box-shadow: 0 0 0 2px var(--c-500);
}
.way span {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: 700 var(--fs-label)/1.2 var(--font-latin);
}
.way small {
  font-size: var(--fs-caption);
  font-weight: 700;
  color: var(--coral-ink);
}

.profile {
  --radius: var(--radius-l);
  --field: var(--c-100);
  --field-shadow: none;
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 92px;
  padding: 0 8px 0 12px;
  box-sizing: border-box;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: var(--shadow-paper);
}
/* The current pet rises from a coral disc cut off by the card's bottom edge. */
.portrait {
  position: relative;
  flex: none;
  align-self: flex-end;
  width: 112px;
  height: 84px;
}
.portrait::before {
  content: "";
  position: absolute;
  left: 50%;
  /* 104px disc, 10% larger, grown from the same center (was bottom: -34px). */
  bottom: calc(-34px - 104px * 0.05);
  width: calc(104px * 1.1);
  aspect-ratio: 1;
  border-radius: 50%;
  transform: translateX(-50%);
  background: var(--c-500);
  --paper: 0;
}
:root[data-theme="circus"] .portrait::before {
  background: var(--c-200);
}
.bust {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  filter: var(--sticker);
  transform: translateX(4px);
}
.nick {
  flex: 0 1 196px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: var(--fs-label);
  font-weight: 700;
  color: var(--ink-2);
}
.nick .ui-input {
  width: 100%;
  height: 34px;
  box-sizing: border-box;
  font: 800 var(--fs-number)/1 var(--font);
}
.stats {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.stats > span,
.tap-key {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 2px 8px 2px 14px;
  font-size: var(--fs-caption);
  font-weight: 700;
  color: var(--ink-3);
  white-space: nowrap;
}
.stats b {
  overflow: hidden;
  text-overflow: ellipsis;
  font: 800 var(--fs-heading)/1 var(--font-latin);
  color: var(--ink);
}
/* 累计敲击 is a white key that keeps the stat's look: same number and label, a face that lifts under the pointer, and
   a small grid mark for the heatmap it opens. The negative margin keeps its text level with the other stats. */
.stats .tap-key {
  height: auto;
  margin: -4px 0;
  padding: 6px 8px 6px 14px;
  align-items: flex-start;
  justify-content: center;
  text-align: left;
}
.tap-key small {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font: inherit;
}
.tap-key small .icon {
  color: var(--coral-ink);
}

.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.column {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
/* Both columns end level. The rows each platform shows differ (the panel size, start at login and the run log on the
   desktop, run as administrator on Windows only), so the shorter column shares what it lacks out among its groups and
   their rows, a few pixels a row, rather than leave blank paper under its last one. */
.column > section {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
}
.column > section > .ui-group {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
}
/* One grid for both columns: rows are 48px at least, and a title (24px line, 10px under it) with the 14px gap above it
   is 48px as well, so while the columns hold as much, every row of one sits level with a row of the other. */
.column > section > .ui-label {
  line-height: 24px;
}
.columns .ui-group > .ui-row {
  flex: 1 0 48px;
}
.columns .ui-row.off > span:first-child {
  color: var(--ink-3);
}
.columns .ui-switch:disabled {
  opacity: 0.45;
  cursor: default;
}
.columns .ui-row {
  gap: 10px;
  min-height: 48px;
  padding: 6px 14px;
}
.columns .ui-ctl {
  width: 172px;
}
/* A slider with a switch after it: narrower by the switch and the gap, so it starts where the other sliders do. */
.columns .ui-ctl.beside-switch {
  width: calc(172px - 42px - 10px);
  gap: 8px;
}
.columns .ui-ctl.beside-switch .ui-val {
  width: 34px;
}
/* A row's name stays on one line. */
.columns .ui-row > span:first-child,
.columns .ui-row > label:first-child {
  flex: none;
  white-space: nowrap;
}
@container panel (max-width: 860px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
  .profile {
    flex-wrap: wrap;
    gap: 0 12px;
    padding-top: 10px;
  }
  .portrait {
    align-self: flex-start;
    width: 76px;
    height: 58px;
  }
  .portrait::before {
    bottom: calc(-8px - 72px * 0.05);
    width: calc(72px * 1.1);
  }
  .bust {
    transform: translateX(3px);
  }
  .nick {
    flex: 1;
  }
  .stats {
    flex: 0 0 100%;
    margin: 8px 0 10px;
  }
}
</style>
