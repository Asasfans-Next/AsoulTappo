<script setup lang="ts">
// Starting a dou dizhu game: the three seats on a strip of the mat, the base stake as three keys in a tray, and the
// key that goes. [mode] picks how: "match" waits in the server's queue, in a room or not (each stake shows how many
// others wait at it); on a server with the hall it sits down instead, at the fullest public table of the stake or at
// one of those listed under the tray (src/ddz/hall.ts), the strip showing where the go key seats the save and each
// stake counting who sits or waits there; "invite" picks two members of the room (the members as keys, those who
// cannot be asked greyed); "open" opens a table in the room, the two other seats left empty. "call" asks one member to
// the open table this save opened, at its stake: no tray, the members as keys.
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { DdzLobby } from "../../net/protocol";
import { hallOn, hallPreview, hallSeated, hallTables, withHeldTables } from "../../ddz/hall";
import { ddzHallOn, loadDdzLobby, status } from "../../stores/player";
import { dndRefusal, duelDnd, members, shownNick, youId } from "../../stores/room";
import { settings } from "../../stores/settings";
import {
  callDdz, ddz, ddzCanCall, ddzCanHallSit, ddzCanInvite, ddzCanOpen, ddzCanQueue, ddzCanStart, ddzConfig, ddzDeposit,
  ddzLink, ddzOthersWaiting, ddzQueue, ddzRetry, ddzStakeOpen, inviteDdz, openDdz, queueDdz, quickSitDdz,
} from "../../stores/ddz";
import CharacterAvatar from "../../ui/CharacterAvatar.vue";
import Icon from "../../ui/Icon.vue";
import Modal from "../../ui/Modal.vue";
import DdzHallRow from "./DdzHallRow.vue";
import DdzSeats from "./DdzSeats.vue";

/** Bets need an account here and none is signed in; [to]: where the sheet is drawn (Modal), when not on the panel. */
const props = defineProps<{ needAccount?: boolean; mode: "match" | "invite" | "open" | "call"; to?: string }>();
const emit = defineEmits<{ close: [] }>();

/**
 * For the queue: what the server says of it (GET /api/ddz/lobby), read every few seconds while the sheet is up. Each
 * read names the list of tables it holds, which the server then leaves out while it is the same.
 */
const POLL_MS = 4000;
const lobby = ref<DdzLobby | null>(null);
let poll: ReturnType<typeof setTimeout> | undefined;
let alive = true;
async function read() {
  clearTimeout(poll);
  const got = await loadDdzLobby(lobby.value?.hallTag);
  if (!alive) return;
  if (got && got !== "off") lobby.value = withHeldTables(got, lobby.value);
  poll = setTimeout(read, POLL_MS);
}
if (props.mode === "match") void read();
onBeforeUnmount(() => { alive = false; clearTimeout(poll); });
/**
 * The server has the hall: "match" sits down instead of waiting in the queue. Until the sheet's first answer, as the
 * desk last heard.
 */
const hall = computed(() => props.mode === "match" && (lobby.value ? hallOn(lobby.value) : ddzHallOn.value));
/** The own open table, left out of the hall's list and counts. */
const own = computed(() => (ddz.value?.phase === "open" ? ddz.value.id : undefined));
/**
 * Others waiting at [base]: in the queue, the dou dizhu connection's counts while it is up, else the server's last
 * answer; with the hall, those sitting at its tables there too.
 */
function waitingAt(base: number): number {
  const seated = hall.value ? hallSeated(lobby.value, base, own.value) : 0;
  if (ddzLink.value === "open") return ddzOthersWaiting(base) + seated;
  const n = lobby.value?.tiers.find((x) => x.base === base)?.waiting ?? 0;
  return Math.max(0, n - (ddzQueue.value?.base === base ? 1 : 0)) + seated;
}
/** A stake this save can pay: as its shards say, and as the server last said. */
const affords = (s: number) => ddzStakeOpen(s) && (lobby.value?.tiers.find((x) => x.base === s)?.afford ?? true);

const stakes = computed(() => ddzConfig.value?.stakes ?? []);
/** In the queue, the open stake most others wait at comes first. */
const first = () => (props.mode === "match"
  ? [...stakes.value].filter(affords).sort((a, b) => waitingAt(b) - waitingAt(a))[0]
  : stakes.value.find(ddzStakeOpen));
const base = ref(first() ?? 0);
watch(stakes, (list) => { if (!list.includes(base.value) || !affords(base.value)) base.value = first() ?? 0; });
/** The player picked the stake: the lobby's first answer leaves it, unless it cannot be paid. */
const stakePicked = ref(false);
function pickStake(s: number) {
  base.value = s;
  stakePicked.value = true;
}
// The first answer of the server may say a stake cannot be paid, or where others wait.
watch(lobby, (now, before) => {
  if (!before && now && (!stakePicked.value || !affords(base.value))) base.value = first() ?? base.value;
});

/** The open table being called to ("call"). */
const table = computed(() => (props.mode === "call" && ddz.value?.phase === "open" ? ddz.value : null));
const others = computed(() => [...members.values()].filter((m) => m.id !== youId.value));
/** Two members to invite ("invite"), or one to call ("call"). */
const picked = ref<string[]>([]);
const want = computed(() => (props.mode === "call" ? 1 : 2));
const pickable = (id: string) => {
  const m = members.get(id);
  return !!m && (props.mode === "call" ? ddzCanCall(m) : ddzCanInvite(m));
};
// A member picked who left, or sat down at another table, is dropped.
watch(() => picked.value.filter(pickable), (still) => { if (still.length !== picked.value.length) picked.value = still; });
function toggle(id: string) {
  if (want.value === 1) picked.value = picked.value.includes(id) ? [] : [id];
  else picked.value = picked.value.includes(id) ? picked.value.filter((x) => x !== id) : picked.value.length < 2 ? [...picked.value, id] : picked.value;
}
/** The hall's tables at the stake picked, fullest first. */
const hallRows = computed(() => (hall.value ? hallTables(lobby.value, base.value, own.value) : []));
const seats = computed(() => {
  const me = { character: settings.character, nick: settings.nick.trim() || "我" };
  // Where the go key seats the save: the fullest table of the stake, or a table of its own.
  if (hall.value) return hallPreview(hallRows.value[0], me, (s) => ({ character: s.character, nick: shownNick(s) }));
  const face = (id: string | undefined) => {
    if (id === youId.value) return me;
    const m = id ? members.get(id) : undefined;
    return m ? { character: m.character, nick: shownNick(m) } : null;
  };
  if (table.value) {
    // The table's seats, the one picked shown in the first empty seat.
    let call: string | undefined = picked.value[0];
    return table.value.seats.map((s, i) => {
      if (i === table.value!.you) return me;
      if (s.pending) return "pending" as const;
      if (s.id) return { character: s.character, nick: shownNick(s) };
      const shown = face(call);
      call = undefined;
      return shown;
    });
  }
  if (props.mode !== "invite") return [null, me, null];
  return [face(picked.value[0]), me, face(picked.value[1])];
});

/** What stands in the way of a game, in words; "" when nothing does. */
const blocked = computed(() => {
  const cfg = ddzConfig.value;
  const s = status.value;
  if (!cfg || !s?.ddz) return "";
  if (props.mode === "call") return "";
  if (props.needAccount || (lobby.value && !lobby.value.account)) return "登录 Asasfans 账号后才能斗地主";
  if ((lobby.value?.taps ?? s.totals.taps) < cfg.minTaps) {
    const need = cfg.minTaps % 10000 === 0 ? `${cfg.minTaps / 10000} 万` : cfg.minTaps.toLocaleString("en-US");
    return `累计敲击满 ${need} 下后可以斗地主`;
  }
  if (s.ddz.net >= cfg.dailyWinCap) return "今天赢到上限了，明天再来";
  if (!cfg.stakes.some(affords)) return "碎片不够押金";
  if (props.mode === "match" && hall.value) return duelDnd() ? dndRefusal("入座") : "";
  if (props.mode === "match") return duelDnd() ? dndRefusal("匹配") : ddzRetry.value ? "稍后再匹配" : "";
  if (props.mode === "open") return duelDnd() ? dndRefusal("开桌") : "";
  if (others.value.filter(ddzCanInvite).length < 2) return "房间里要有两位能上桌的伙伴";
  return "";
});
const ready = computed(() => {
  switch (props.mode) {
    case "call": return !!table.value && picked.value.length === 1;
    case "match": return affords(base.value) && (hall.value ? ddzCanHallSit.value : ddzCanQueue.value);
    case "open": return ddzStakeOpen(base.value) && ddzCanOpen.value;
    default: return ddzStakeOpen(base.value) && ddzCanStart.value && picked.value.length === 2;
  }
});
const go = { match: "匹配", invite: "邀请", open: "开桌", call: "邀请" };
function send() {
  if (!ready.value) return;
  if (props.mode === "call") callDdz(picked.value[0]!, table.value!.id);
  else if (props.mode === "match" && hall.value) quickSitDdz(base.value);
  else if (props.mode === "match") queueDdz(base.value);
  else if (props.mode === "open") openDdz(base.value);
  else inviteDdz([...picked.value], base.value);
  emit("close");
}
</script>

<template>
  <Modal title="斗地主" flush :to="to" @close="emit('close')">
    <div class="strip">
      <h3>斗地主</h3>
      <DdzSeats :seats="seats" />
    </div>
    <div class="body">
      <div v-if="table">
        <p class="label">底分</p>
        <p class="fixed"><Icon name="shard" :size="14" />{{ table.base.toLocaleString("en-US") }}</p>
      </div>
      <div v-else>
        <p class="label">底分</p>
        <div class="stakes">
          <button
            v-for="s in stakes" :key="s" type="button" class="ui-btn stake" :class="{ primary: base === s }"
            :aria-pressed="base === s" :disabled="!affords(s)"
            :title="affords(s) ? undefined : `碎片不够押金 ${ddzDeposit(s).toLocaleString('en-US')}`" @click="pickStake(s)"
          >
            <Icon name="shard" :size="14" />{{ s.toLocaleString("en-US") }}
            <em v-if="mode === 'match' && waitingAt(s)" class="waiting"><Icon name="users" :size="11" />{{ waitingAt(s) }}</em>
          </button>
        </div>
      </div>
      <div v-if="mode === 'invite' || mode === 'call'">
        <p class="label">邀请</p>
        <div v-if="others.length" class="members">
          <button
            v-for="m in others" :key="m.id" type="button" class="ui-btn member" :class="{ on: picked.includes(m.id) }"
            :aria-pressed="picked.includes(m.id)" :disabled="!pickable(m.id) || (picked.length === want && !picked.includes(m.id))"
            @click="toggle(m.id)"
          >
            <CharacterAvatar class="face" :character="m.character" :size="32" />
            <span>{{ shownNick(m) }}</span>
            <i v-if="picked.includes(m.id)" class="tick"><Icon name="check" :size="12" /></i>
          </button>
        </div>
        <p v-else class="ui-empty">房间里还没有别人</p>
      </div>
      <div v-if="hallRows.length" class="ui-group ui-frame hall">
        <DdzHallRow v-for="r in hallRows" :key="r.table" :table="r" :base="base" :open="ready" @sat="emit('close')" />
      </div>
      <p v-if="blocked" class="blocked">{{ blocked }}</p>
      <button v-else type="button" class="ui-btn primary go" :disabled="!ready" @click="send">{{ hall ? "入座" : go[mode] }}</button>
    </div>
  </Modal>
</template>

<style scoped>
/* A strip of the table's mat across the top of the sheet, the three seats on it. */
.strip {
  position: relative;
  height: 150px;
  padding-bottom: 16px;
  box-sizing: border-box;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: var(--grad-sky);
  --paper: 0;
  color: var(--ground-ink, currentColor);
}
.strip::before {
  content: "";
  position: absolute;
  inset: 8px;
  border-radius: 13px;
  box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.5);
  pointer-events: none;
}
.strip::after {
  content: "";
  position: absolute;
  inset: 0;
  background: #fff;
  --paper: 0;
  opacity: 0.3;
  pointer-events: none;
  mask: radial-gradient(circle, #000 1.1px, transparent 1.5px) 0 0 / 14px 14px, radial-gradient(120% 120% at 100% 0, #000 10%, transparent 55%);
  mask-composite: intersect;
  -webkit-mask-composite: source-in;
}
.strip h3 { position: absolute; left: 22px; top: 18px; margin: 0; font: 800 18px/1.2 var(--font); color: #fff; z-index: 1; }
.strip .seats { position: relative; z-index: 1; }
/* The Aulos look: a night band (ui/tokens.css), as the 斗地主 banner has it: its inner line and dots in coral. */
:root[data-theme="aulos"] .strip {
  background: var(--night-band);
  --paper: 1;
  color: var(--ink-paper);
  box-shadow: var(--night-band-rim);
}
:root[data-theme="circus"] .strip {
  background: var(--velvet-band);
  --paper: 1;
  color: var(--on-ink);
  box-shadow: var(--velvet-band-rim);
}
:root[data-theme="aulos"] .strip::before { box-shadow: inset 0 0 0 1.5px rgb(255 178 122 / 0.26); }
:root[data-theme="aulos"] .strip::after { background: var(--night-band-dots); opacity: 0.2; }
:root[data-theme="circus"] .strip::after { background: var(--rose-gold-ink); opacity: 0.2; }
:root[data-theme="circus"] .strip::before { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--rose-gold-edge) 55%, transparent); }
:root[data-theme="circus"] .strip h3 { text-shadow: 0 2px 0 var(--c-900); }
:root[data-theme="circus"] .stake .icon,
:root[data-theme="circus"] .stake .waiting { color: var(--coral-ink); }
:root[data-theme="circus"] .stake.primary:not(:disabled) { color: var(--surface); text-shadow: 0 1px 0 var(--c-900); }
:root[data-theme="circus"] .stake.primary:not(:disabled) .icon,
:root[data-theme="circus"] .stake.primary:not(:disabled) .waiting { color: var(--rose-gold-ink); }
:root[data-theme="circus"] .member .face { box-shadow: 0 0 0 2px var(--surface); }
:root[data-theme="circus"] .member .tick { background: var(--velvet); color: var(--surface); }
:root[data-theme="circus"] .fixed .icon { color: var(--coral-ink); }
:root[data-theme="aulos"] .strip h3 { text-shadow: 0 2px 0 #000; }
/* The full Aulos look: scan lines instead of the dots. */
:root[data-brand="aulos"] .strip::after {
  -webkit-mask: var(--scan-lines), radial-gradient(120% 120% at 100% 0, #000 10%, transparent 55%);
  mask: var(--scan-lines), radial-gradient(120% 120% at 100% 0, #000 10%, transparent 55%);
  -webkit-mask-composite: source-in;
  mask-composite: intersect;
  opacity: 0.18;
  animation: night-scan 1.6s steps(4, end) infinite;
}
:root[data-brand="aulos"] .calm .strip::after { animation: none; }

.body { padding: 18px 24px 22px; display: flex; flex-direction: column; gap: 16px; }
.label { margin: 0 0 8px; font: 800 12px/1 var(--font); color: var(--ink-2); }

/* The base stakes: three keys in one tray, all alike; the one chosen is the coral key, pressed down. A stake whose
   deposit the save cannot pay is greyed, the deposit in its tooltip. */
.stakes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding: 6px 6px 8px;
  border-radius: calc(var(--radius-key) + 6px);
  background: var(--c-100);
  --paper: 1;
  color: var(--ground-ink, currentColor);
}
.stake { height: 44px; min-width: 0; padding: 0; gap: 3px; font: 800 18px/1 var(--font-latin); }
.stake .icon { color: var(--c-600); }
.stake.primary:not(:disabled) { color: #fff; text-shadow: 0 1px 0 var(--c-600); }
.stake.primary:not(:disabled) .icon { color: #fff; }
.stake:disabled, .stake:disabled .icon { color: var(--ink-3); }
/* Others waiting at a stake: a small count in the key's corner. */
.stake { position: relative; }
.stake .waiting {
  position: absolute;
  top: 4px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font: 800 11px/1 var(--font-latin);
  font-style: normal;
  color: var(--c-600);
}
.stake .waiting .icon { color: inherit; }
.stake.primary:not(:disabled) .waiting { color: #fff; }
.stake:disabled .waiting { color: var(--ink-3); }

/* The room's members: a key each, with a face. A picked one stays down with a tick. */
.members { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; max-height: 164px; overflow: auto; padding: 2px 2px 5px; margin: -2px -2px -5px; }
.member { height: 44px; min-width: 0; padding: 0 12px 0 6px; justify-content: flex-start; gap: 8px; font-size: 13px; }
.member .face { border-radius: 50%; box-shadow: 0 0 0 2px #fff; }
.member span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.member .tick { margin-left: auto; flex: none; width: 18px; height: 18px; border-radius: 50%; background: var(--c-500); --paper: 0; display: grid; place-items: center; color: #fff; }
.member:disabled .face { filter: grayscale(1); opacity: 0.7; }

/* The stake of the table called to: as a stake key, but fixed. */
.fixed { margin: 0; height: 44px; display: flex; align-items: center; justify-content: center; gap: 3px; border-radius: var(--radius-key); background: var(--c-100); --paper: 1; font: 800 18px/1 var(--font-latin); color: var(--ink); }
.fixed .icon { color: var(--c-600); }

/* The hall's tables at the stake picked. The sheet fits the panel at its smallest (a 460px face, 420px for the sheet):
   the sheet without them is 326px high, and each row takes 64px, so rows past the ones that fit are left out. */
@container panel (max-height: 590px) {
  .hall > :nth-child(3) { display: none; }
}
@container panel (max-height: 525px) {
  .hall > :nth-child(2) { display: none; }
}

.go { height: 42px; font-size: 15px; }
.blocked { margin: 0; height: 42px; display: grid; place-items: center; border-radius: var(--radius-key); background: var(--c-50); --paper: 1; font: 800 var(--fs-body)/1.3 var(--font); color: var(--ink-2); text-align: center; }
</style>
