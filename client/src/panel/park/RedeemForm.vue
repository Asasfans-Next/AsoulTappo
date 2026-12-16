<script setup lang="ts">
// Redeem codes (protocol/PROTOCOL.md 兑换码), in the coin page's bottom bar: the field and one key on one line; why
// not, or the reward in big numbers, shows between them. Coins redeemed also rise from the top bar's coin chip.
// On a server with account login only a save linked to an account redeems, so a guest gets the sign-in instead.
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import { Api, type ServerInfo } from "../../net/api";
import { toHttpBase } from "../../net/protocol";
import { accountLoginTrusted } from "../../net/trust";
import { activeAccount, saveCode } from "../../stores/player";
import { parkTry } from "../../stores/park";
import { settings } from "../../stores/settings";
import { reducedMotion } from "../../stores/theme";
import Icon from "../../ui/Icon.vue";
import AccountDialog from "../AccountDialog.vue";
import { redeemFocus } from "./band";
import { COIN_SMALL } from "./coin";
import { popCoins } from "./pops";
import { redeemMessage } from "./redeem";

const code = ref("");
const inputEl = ref<HTMLInputElement>();
const busy = ref(false);
const reward = ref<{ shards: number; coins: number } | null>(null);
/** Counts rewards, so the same amount twice still pops anew. */
const rewardId = ref(0);
const error = ref("");
/** Increments on each error so the field replays its subtle nudge. */
const errorSeq = ref(0);
/** The server answered login_required, or says up front that it signs in with accounts and this device has none. */
const needLogin = ref(false);
const signingIn = ref(false);
/** When the lock after too many wrong codes ends (ms), 0 when not locked. */
const lockedUntil = ref(0);
const now = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | undefined;

const info = ref<ServerInfo | null>(null);
const server = toHttpBase(settings.serverUrl);
new Api(() => server, () => saveCode.value).info().then((r) => {
  if (server !== toHttpBase(settings.serverUrl)) return;
  info.value = r;
  if (r.accountLogin && !activeAccount()) needLogin.value = true;
}).catch(() => { /* an older server without accounts: the redeem answer tells */ });
/** The account service to sign in with; null when the server or the service is not trusted. */
const mainApi = computed(() => {
  const i = info.value;
  return i?.accountLogin && i.mainApi && accountLoginTrusted(toHttpBase(settings.serverUrl), i.mainApi) ? i.mainApi : null;
});
watch(() => activeAccount()?.token, (token) => { if (token) needLogin.value = false; });

const locked = computed(() => lockedUntil.value > now.value);
const lockMinutes = computed(() => Math.max(1, Math.ceil((lockedUntil.value - now.value) / 60000)));
watch(locked, (on) => {
  if (on || !ticker) return;
  clearInterval(ticker);
  ticker = undefined;
  error.value = "";
});
onBeforeUnmount(() => clearInterval(ticker));

function lock(seconds: number) {
  lockedUntil.value = Date.now() + seconds * 1000;
  now.value = Date.now();
  ticker ??= setInterval(() => { now.value = Date.now(); }, 1000);
}

async function redeem() {
  const text = code.value.trim();
  if (!text || busy.value || locked.value) return;
  code.value = text;
  busy.value = true;
  error.value = "";
  reward.value = null;
  const r = await parkTry<{ redeemed: { shards: number; coins: number } }>("POST", "/api/redeem", { code: text });
  busy.value = false;
  if (r.ok) {
    reward.value = r.data.redeemed;
    rewardId.value++;
    code.value = "";
    if (r.data.redeemed.coins > 0) popCoins(r.data.redeemed.coins);
    return;
  }
  const e = r.error;
  if (e.code === "login_required") {
    needLogin.value = true;
    return;
  }
  if (e.code === "too_many_tries") lock(Number(e.detail.seconds) || 900);
  error.value = redeemMessage(e.code, e.message);
  errorSeq.value++;
}
/** Typing a new code clears what the last one said. */
function typed() {
  error.value = "";
  reward.value = null;
}
/** Pasting trims surrounding whitespace and line breaks automatically so copied codes work on the first press. */
function onPaste(e: ClipboardEvent) {
  const raw = e.clipboardData?.getData("text");
  if (raw == null) return;
  e.preventDefault();
  const cleaned = raw.trim().replace(/[\r\n\t]+/g, "");
  const el = e.target as HTMLInputElement;
  const start = el.selectionStart ?? code.value.length;
  const end = el.selectionEnd ?? code.value.length;
  const next = (code.value.slice(0, start) + cleaned + code.value.slice(end)).trim().slice(0, 64);
  code.value = next;
  typed();
  void nextTick(() => {
    const pos = Math.min(next.length, start + cleaned.length);
    el.setSelectionRange(pos, pos);
  });
}
function onBlur() {
  const trimmed = code.value.trim();
  if (trimmed !== code.value) code.value = trimmed;
}
function clearCode() {
  code.value = "";
  typed();
  inputEl.value?.focus({ preventScroll: true });
}
// A way here from elsewhere (the notice board's 去兑换) asks for the field once it is on show. Kept alive, the form
// takes it only while active and in the page; with no field (sign-in first) the ask waits until the coin page is left.
let active = false;
function takeFocus() {
  if (!active || !redeemFocus.value) return;
  void nextTick(() => {
    const el = inputEl.value;
    if (!redeemFocus.value || !el?.isConnected) return;
    redeemFocus.value = false;
    el.focus();
  });
}
onMounted(() => { active = true; takeFocus(); });
onActivated(() => { active = true; takeFocus(); });
onDeactivated(() => { active = false; });
watch(redeemFocus, takeFocus, { flush: "post" });
const shownError = computed(() => (locked.value ? `输错太多次，${lockMinutes.value} 分钟后再试` : error.value));
const fmt = (n: number) => n.toLocaleString("en-US");
</script>

<template>
  <AccountDialog v-if="signingIn && mainApi" :main-api="mainApi" start="login" @close="signingIn = false" @done="signingIn = false" />
  <div v-if="needLogin" class="redeem-bar login" :class="{ calm: reducedMotion }">
    <p class="why"><Icon name="lock" :size="16" />登录 Asasfans 账号后兑换</p>
    <button v-if="mainApi" type="button" class="ui-btn primary" @click="signingIn = true">登录</button>
  </div>
  <form v-else class="redeem-bar" :class="{ calm: reducedMotion }" @submit.prevent="redeem">
    <label class="name" for="redeem-code">兑换码</label>
    <div :key="errorSeq" class="code-wrap" :class="{ invalid: !!shownError, busy }">
      <input
        ref="inputEl" id="redeem-code" v-model="code" class="ui-input code" :class="{ 'has-clear': !!code && !busy && !locked }"
        maxlength="64" placeholder="XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false"
        :disabled="busy || locked" :aria-invalid="shownError ? 'true' : undefined"
        @input="typed" @paste="onPaste" @blur="onBlur"
      />
      <button
        v-if="code && !busy && !locked" type="button" class="clear-key" title="清空" aria-label="清空"
        @click="clearCode"
      ><Icon name="close" :size="12" /></button>
    </div>
    <p v-if="shownError" class="err" role="alert">{{ shownError }}</p>
    <p v-else-if="reward" :key="rewardId" class="got" role="status" aria-live="polite">
      <span v-if="reward.shards" :title="`碎片 +${fmt(reward.shards)}`"><Icon name="shard" :size="22" />+{{ fmt(reward.shards) }}</span>
      <span v-if="reward.coins" :title="`驼币 +${fmt(reward.coins)}`"><img :src="COIN_SMALL" alt="" draggable="false" />+{{ fmt(reward.coins) }}</span>
    </p>
    <button
      type="submit" class="ui-btn primary go" :class="{ submitting: busy }"
      :disabled="!code.trim() || busy || locked" :aria-busy="busy"
      @keydown.enter="($event as KeyboardEvent).repeat && $event.preventDefault()"
    >兑换</button>
  </form>
</template>

<style scoped>
/* One line in the page's bottom bar (.park-actions): the field takes what the rest leaves. */
.redeem-bar {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
}
.name {
  flex: none;
  font: 800 var(--fs-strong)/1 var(--font);
  color: var(--ink-2);
}
.code-wrap {
  position: relative;
  flex: 1 1 120px;
  min-width: 0;
  max-width: 340px;
  display: flex;
  align-items: center;
}
.code-wrap.invalid {
  animation: err-nudge 260ms var(--ease-out);
}
.code {
  width: 100%;
  font: 800 var(--fs-strong)/1 var(--font-latin);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  background: var(--surface);
  --paper: 1;
  box-shadow: inset 0 1px 2px rgba(var(--c-900-rgb), 0.06), var(--shadow-paper);
  transition: box-shadow var(--dur-fast), background var(--dur-fast), opacity var(--dur-fast);
}
.code.has-clear {
  padding-right: 32px;
}
.code::placeholder {
  letter-spacing: 0.12em;
  color: var(--ink-3);
}
.code:hover:not(:disabled):not(:focus) {
  box-shadow: inset 0 0 0 1px var(--c-300), var(--shadow-paper);
}
.code:focus {
  background: #fff;
  --paper: 0;
  box-shadow: 0 0 0 2px var(--ink), 0 6px 14px -8px rgba(var(--c-900-rgb), 0.25);
}
:root[data-theme="circus"] .code:focus {
  background: var(--surface);
}
.code-wrap.invalid .code:not(:focus) {
  box-shadow: 0 0 0 1.5px var(--c-700), var(--shadow-paper);
}
.code:disabled {
  background: color-mix(in oklab, var(--c-100) 45%, var(--surface));
  --paper: 1;
  color: var(--ink-3);
  cursor: default;
}
.clear-key {
  position: absolute;
  right: 6px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--c-100);
  --paper: 1;
  color: var(--ink-2);
  cursor: pointer;
  transition: background var(--dur-fast), color var(--dur-fast);
}
.clear-key:hover {
  background: var(--c-200);
  --paper: 1;
  color: var(--ink);
}
.go {
  flex: none;
  min-width: 84px;
  margin-left: auto;
}
.go.submitting {
  cursor: progress;
}
.err {
  min-width: 0;
  margin: 0;
  padding: 3px 9px;
  border-radius: var(--radius-s);
  background: color-mix(in oklab, var(--bad-soft) 72%, var(--surface));
  --paper: 1;
  font-size: var(--fs-label);
  font-weight: 700;
  line-height: 1.3;
  color: var(--coral-ink);
}
/* The reward lands like the update reward: big coral numbers, popping in. */
.got {
  display: flex;
  align-items: center;
  gap: 4px 18px;
  margin: 0;
}
.got span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font: 800 30px/1 var(--font-latin);
  font-variant-numeric: tabular-nums;
  color: var(--coral-ink);
  animation: got-pop 520ms var(--ease-pop) both;
}
.got span + span {
  animation-delay: 90ms;
}
.got svg {
  color: var(--c-600);
}
.got img {
  width: 24px;
  height: 24px;
  filter: drop-shadow(0 1px 1px rgba(var(--c-900-rgb), 0.25));
}
@keyframes got-pop {
  0% { opacity: 0; scale: 0.4; translate: 0 10px; }
  100% { opacity: 1; scale: 1; translate: 0 0; }
}
@keyframes err-nudge {
  0%, 100% { transform: translateX(0); }
  28% { transform: translateX(-4px); }
  68% { transform: translateX(3px); }
}
.calm .got span,
.calm .code-wrap.invalid {
  animation: none;
}
.calm .code,
.calm .clear-key {
  transition: none;
}
.why {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font: 700 var(--fs-body)/1.4 var(--font);
  color: var(--ink);
}
.why svg {
  color: var(--coral-ink);
}
.login {
  justify-content: space-between;
}
.login .primary {
  min-width: 96px;
}

@container panel (max-width: 760px) {
  .redeem-bar {
    gap: 10px;
  }
  .code-wrap {
    max-width: none;
  }
  .got span {
    font-size: 24px;
  }
}
@container panel (max-height: 560px) {
  .go {
    height: 32px;
    min-width: 72px;
  }
  .code {
    height: 32px;
  }
}
</style>
