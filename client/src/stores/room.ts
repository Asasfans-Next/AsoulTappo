import { computed, markRaw, reactive, ref, watch } from "vue";
import { dropRoom, nameRoom, noteRoom } from "../recentRooms";
import { RoomClient, type ConnState, type RoomEvents } from "../net/RoomClient";
import { TapBatcher } from "../net/TapBatcher";
import { remoteMotion } from "../net/MotionFrames";
import { noteActivity } from "./activity";
import { MotionSender } from "../net/MotionSender";
import {
  restingMotion, toHttpBase, ROOM_NAME_MAX, type CheerState, type DdzClientMessage, type DdzMessage, type DuelMessage, type Hand,
  type DdzHello, type ListenClientMessage, type ListenErrorCode, type ListenState, type Member, type MemberProfile, type PetMotion,
  type ProfilePatch, type PublicRoom, type RoomInfo,
} from "../net/protocol";
import { ownsEmote } from "../items";
import { getEmote, memberOf } from "../manifest";
import { faceKey, faceOf } from "../scratch";
import { EmotePlayer, SEND_INTERVAL_MS, type EmoteFrame } from "../pet/EmotePlayer";
import { TapCombo, type ComboFrame } from "../pet/TapCombo";
import { settings } from "./settings";
import { shownStatus } from "./away";
import { activeAccount, account, collection, token, saveCode, online, reloadStatus, setAccount, status } from "./player";
import { agreed } from "../legal/consent";
import { Api, authHeaders } from "../net/api";
import { isMirrorWindow, writeLog } from "../composables/tauri";
import { requestDesktop } from "../desktop/transport";
import { economy } from "./economy";
import { STANDALONE, serverFetch } from "../edition";

export interface RemoteMember extends Member {
  /** increments on every tap batch -> short keyboard bounce */
  pulse: number;
  emote: EmoteFrame | null;
  combo: ComboFrame | null;
  /** Shards a scratch card or a duel just paid this member, shown over the pet for a moment. */
  win: ComboFrame | null;
  /** Increments when the member drank water after a reminder: a cup beside the pet for a moment. */
  sip: number;
  motion: PetMotion;
}

/** This client's rock-paper-scissors duel, from the invite to a short look at how it ended. */
export interface DuelState {
  id: string;
  /** The other member, named as when the invite came. */
  other: { id: string; nick: string; character: string };
  /** This client sent the invite. */
  sent: boolean;
  bet: number;
  prize: number;
  phase: "invite" | "throw" | "result" | "over";
  /** The invite was answered; waiting for the bets to be taken. */
  answered: boolean;
  round: number;
  /** The current countdown: its length and its end in local ms. */
  sec: number;
  until: number;
  /** Hand thrown this round. */
  hand: Hand | null;
  /** Hands of the last draw, or the final ones. */
  shown: { mine: Hand | null; theirs: Hand | null } | null;
  won: boolean;
  /** Why it ended without a winner (duel_over). */
  reason: string;
}

/** How long a scratch card win stays over a pet. */
const WIN_MS = 3600;
/** How long the outcome of a duel stays beside the own pet. */
export const DUEL_END_MS = 4000;
/** Rock-paper-scissors numbers from the server's economy; null without them. */
export const duelConfig = computed(() => economy.value?.duel ?? null);

export const conn = ref<ConnState>("idle");
export const roomId = ref("");
export const youId = ref("");
export const lastError = ref("");
export const members = reactive(new Map<string, RemoteMember>());
const players = new Map<string, {
  emote: EmotePlayer; combo: TapCombo; win: TapCombo;
}>();

export const others = computed(() => [...members.values()].filter((m) => m.id !== youId.value));
export const me = computed(() => members.get(youId.value) ?? null);
export const inRoom = computed(() => conn.value === "open" && !!youId.value);
/** Host and public flag of the joined room; null before `joined` and from servers without them. */
export const roomInfo = ref<RoomInfo | null>(null);
export const isHost = computed(() => inRoom.value && !!roomInfo.value?.host && roomInfo.value.host === youId.value);
/**
 * Public rooms of the current server; null until loaded, and when the server has no list. "signin" when the server
 * shows the list only to a signed-in main-site account and none is signed in; "failed" when it did not answer and nothing
 * was shown before.
 */
export type PublicRooms = PublicRoom[] | "signin" | "failed" | null;
export const publicRooms = ref<PublicRooms>(null);

/** A partner's name as shown: their pet's member name while nicknames are hidden. */
export const shownNick = (m: Pick<Member, "nick" | "character">) => (settings.hideNicks ? memberOf(m.character) : m.nick);

/** Stable key of a member for remembering where their pet stands on the desk. */
export const memberKey = (m: Member) => m.uid ?? `nick:${m.nick}`;

function add(m: Member): void {
  members.set(m.id, {
    ...m, pulse: 0, emote: null, combo: null, win: null, sip: 0, motion: markRaw(m.motion ? { ...m.motion } : restingMotion()),
  });
  const rm = members.get(m.id)!;
  remoteMotion.update(m.id, rm.motion);
  players.set(m.id, {
    emote: new EmotePlayer((f) => (rm.emote = f), () => settings.emoteHoldMs),
    combo: new TapCombo((f) => (rm.combo = f)),
    win: new TapCombo((f) => (rm.win = f), WIN_MS),
  });
}

function remove(id: string): void {
  const p = players.get(id);
  p?.emote.clear();
  p?.combo.stop();
  p?.win.stop();
  remoteMotion.remove(id);
  players.delete(id);
  members.delete(id);
}

function clearMembers(): void {
  for (const id of [...members.keys()]) remove(id);
}

/** `rate_limited` errors since the last log line; counted instead of logged one by one. */
let rateLimited = 0;

// What partners do among themselves (moving, tapping, emotes, pokes and wins of their own) is drawn on their pets but
// leaves the desk's idle clock alone (noteActivity): only what reaches this desk keeps its looping decoration going.
const events: RoomEvents = {
  onConnState(s) {
    writeLog("room", rateLimited ? `${s} (${rateLimited} rate_limited before)` : s);
    rateLimited = 0;
    conn.value = s;
    if (s !== "open") {
      motionSender.clear();
      // Membership is rebuilt from `joined` after (re)connect; a duel ends with the connection it was played on.
      clearMembers();
      youId.value = "";
      roomInfo.value = null;
      endDuel();
      endPokes();
      endProfiles();
      endCheer();
      ddzMatchOn.value = false;
      ddzEmoteOn.value = false;
      ddzWatchOn.value = false;
      lastListenState = null;
      if (listenOn.value) {
        listenOn.value = false;
        listenHooks.onClosed?.();
      }
    }
  },
  onJoined(room, you, list, features) {
    roomId.value = room;
    youId.value = you;
    pokeOn.value = features.includes("poke");
    drinkOn.value = features.includes("drink");
    nameOn.value = features.includes("name");
    profileOn.value = features.includes("profile");
    endCheer();
    cheerOn.value = features.includes("cheer");
    ddzMatchOn.value = features.includes("ddz_match");
    ddzEmoteOn.value = features.includes("ddz_emote");
    ddzWatchOn.value = features.includes("ddz_watch");
    listenOn.value = features.includes("listen");
    listenHooks.onJoined?.(room, listenOn.value);
    lastError.value = "";
    clearMembers();
    list.forEach(add);
    writeLog("room", `joined, ${list.length} member(s)`);
    // Only a room that let this desk in is remembered; its name follows with the room's info.
    settings.recentRooms = noteRoom(settings.recentRooms, room, Date.now());
    settings.rejoinRoom = room;
    rejoining = false;
    onlyOpen = false;
  },
  onRoomInfo(info) {
    roomInfo.value = info;
    if (roomId.value && info) settings.recentRooms = nameRoom(settings.recentRooms, roomId.value, info.name);
  },
  onMemberJoined: add,
  onMemberLeft: remove,
  onTap(id, count, total) {
    const m = members.get(id);
    if (!m) return;
    m.taps = total;
    if (id === youId.value) return; // local pet already reacted instantly
    m.pulse += 1;
    players.get(id)?.combo.add(count);
  },
  onEmote(id, name) {
    if (id === youId.value) return; // shown locally on send
    if (!getEmote(name)) return;
    players.get(id)?.emote.play(name);
  },
  onScratch(id, shards) {
    // The shards go up over the winner's pet, and 阿草 takes it as badly as it does at the stall.
    const face = faceKey(faceOf({ kind: "shards", amount: shards, at: [] }));
    if (id === youId.value) {
      noteActivity();
      localWin.add(shards);
      if (face) localPlayer.play(face);
      return;
    }
    const p = players.get(id);
    p?.win.add(shards);
    if (face) p?.emote.play(face);
  },
  onRaceWin(id, coins) {
    // The coins go up over the winner's pet; no stall keeper here.
    if (id === youId.value) {
      noteActivity();
      localWin.add(coins, "coin");
    } else players.get(id)?.win.add(coins, "coin");
  },
  onMotion(id, pose) {
    const member = members.get(id);
    if (member && id !== youId.value) {
      // Kept for the panel's mirror (desktop/bridge.ts) and never watched: pets are drawn from remoteMotion.
      Object.assign(member.motion, pose);
      remoteMotion.update(id, pose);
    }
  },
  onPoke(from, to, quiet) {
    if (to !== youId.value) {
      const m = members.get(to);
      if (m) m.pulse += 1;
      return;
    }
    noteActivity();
    localPet.pulse += 1;
    const m = members.get(from);
    if (!quiet && m && from !== youId.value) showPoked(from, shownNick(m));
  },
  onDrink(id) {
    const m = members.get(id);
    if (!m || id === youId.value) return;
    m.sip += 1;
  },
  onProfile(id, profile) {
    settleProfile(id, profile);
  },
  onCheer(state) {
    cheer.value = state;
  },
  onCheerDone(round, rewards) {
    // Every paid pet shows its shards at once, the own one included; the shard count follows from the server.
    for (const [id, got] of Object.entries(rewards)) {
      if (got <= 0) continue;
      if (id === youId.value) localWin.add(got);
      else players.get(id)?.win.add(got);
    }
    const mine = rewards[youId.value];
    if (mine) noteActivity();
    cheerDone.value = { round, got: mine ?? null };
    if (mine) void reloadStatus();
  },
  onDuel(msg) {
    if ((msg.type === "duel_invite" && (msg.from === youId.value || msg.to === youId.value)) || duel.value?.id === msg.duel) {
      noteActivity();
    }
    onDuelMessage(msg);
  },
  onDdz(msg) {
    noteActivity();
    ddzHooks.message(msg);
  },
  onState(u) {
    const m = members.get(u.id);
    if (!m) return;
    m.character = u.character;
    m.nick = u.nick;
    m.plate = u.plate ?? null;
    m.status = u.status ?? null;
  },
  onListen(state) {
    lastListenState = state;
    listenHooks.onState?.(state);
  },
  onListenError: (code) => listenHooks.onError?.(code),
  onClock: (serverMs, rttMs) => listenHooks.onClock?.(serverMs, rttMs),
  onError(code, message) {
    // A late answer or hand for a duel that already ended, or a poke that arrived inside the server's cooldown
    // after all: nothing to tell.
    if (code === "duel_gone" || code === "poke_cooldown") return;
    // The same for a move at a dou dizhu table that the game had already passed; a play the server refuses gives
    // the keys back.
    if (code === "ddz_gone" || code === "ddz_turn" || code === "ddz_bad") {
      ddzHooks.refused(code);
      return;
    }
    // A watch the server turned down: the store drops it, and the words show as for any refusal.
    if (code === "ddz_busy" || code === "ddz_watch_full") ddzHooks.refused(code);
    if (code === "rate_limited") {
      rateLimited += 1;
      // It may be a join of the dou dizhu queue, which the store sends once more.
      ddzHooks.refused(code);
      return;
    }
    writeLog("room", `error ${code}${rateLimited ? ` (${rateLimited} rate_limited before)` : ""}`);
    rateLimited = 0;
    // The room taken up again on start turned the join down: nothing to tell, and nothing to come back to.
    const quiet = rejoining;
    if (quiet) {
      rejoining = false;
      settings.rejoinRoom = "";
    } else lastError.value = errorText(code, message);
    if (FINAL_ERRORS.has(code)) {
      // The client stopped for good: nothing may join this room again on its own.
      settings.rejoinRoom = "";
      if ((code === "kicked" || code === "banned") && settings.lastRoom === roomId.value) settings.lastRoom = "";
      if (code === "kicked" || code === "banned") settings.recentRooms = dropRoom(settings.recentRooms, roomId.value);
      roomId.value = "";
    } else if (quiet) {
      client.leave();
      roomId.value = "";
    }
  },
};

/** Errors after which the room client stops instead of reconnecting. */
const FINAL_ERRORS = new Set(["room_full", "kicked", "banned", "need_save", "room_closed"]);

function errorText(code: string, message: string): string {
  switch (code) {
    case "room_full":
      return "房间已满(最多 20 人)";
    case "bad_url":
      return "服务器地址无效";
    case "locked":
      return "还没有获得这个物品";
    case "bad_message":
      return "请求无效";
    case "kicked":
    case "banned":
      return "你已被移出这个房间";
    case "need_save":
      return "公开房间需要存档才能加入";
    case "host_needs_save":
      return "需要存档才能公开房间";
    case "host_needs_account":
      return "登录账号后才能公开房间";
    case "not_host":
      return "只有房主可以这样做";
    case "no_member":
      return "这位成员已经离开";
    case "in_duel":
      return "对方正在猜拳";
    case "no_duel":
      return "这个服务器没有猜拳";
    case "duel_locked":
      return "你还不能猜拳";
    case "duel_target_locked":
      return "对方还不能猜拳";
    case "duel_account":
      return "登录 Asasfans 账号后才能猜拳";
    case "duel_target_account":
      return "对方还没有登录 Asasfans 账号";
    case "duel_busy":
      return "你正在猜拳";
    case "duel_target_busy":
      return "对方正在猜拳";
    case "duel_cooldown":
      return "稍后再邀请";
    case "duel_cap":
      return "超出今天的上限";
    case "duel_self":
      return "不能和自己猜拳";
    case "no_shards":
      return "碎片不足";
    case "no_ddz":
      return "这个服务器没有斗地主";
    case "ddz_locked":
      return "你还不能斗地主";
    case "ddz_target_locked":
      return "有人还不能斗地主";
    case "ddz_account":
      return "登录 Asasfans 账号后才能斗地主";
    case "ddz_target_account":
      return "有人还没有登录 Asasfans 账号";
    case "ddz_busy":
      return "你已经在牌桌上";
    case "ddz_target_busy":
      return "有人已经在牌桌上";
    case "ddz_target_old":
      return "有人的版本还没有斗地主";
    case "ddz_cooldown":
      return "稍后再邀请";
    case "ddz_self":
      return "需要三位不同存档的伙伴";
    case "ddz_target_poor":
      return "有人的碎片不够押金";
    case "ddz_cap":
      return "今天赢到上限了";
    case "ddz_target_cap":
      return "有人今天赢到上限了";
    case "ddz_dnd":
      return dndRefusal("匹配");
    case "ddz_match_cooldown":
    case "ddz_full":
      return "稍后再匹配";
    case "ddz_queued":
      return "已在别处匹配";
    case "ddz_watch_full":
      return "观众已满";
    default:
      return message || code;
  }
}

const client = new RoomClient(events);
let panelMotionIds: string[] = [];
let subscribing = false;
/** Pets mount and leave one by one within a render; the room hears the outcome once. */
function subscribeMotion() {
  if (subscribing) return;
  subscribing = true;
  queueMicrotask(() => {
    subscribing = false;
    client.subscribeMotion([...remoteMotion.ids(), ...panelMotionIds]);
  });
}
if (!isMirrorWindow) remoteMotion.onInterest(subscribeMotion);
export function setPanelMotionInterest(ids: string[]): void {
  panelMotionIds = ids;
  subscribeMotion();
}
const motionSender = new MotionSender((pose) => client.sendMotion(pose));
let batcher = new TapBatcher((n) => client.sendTap(n), settings.batchMs);

/** Emote bubble of the local pet (shown immediately, also when offline) and its scratch card or duel win. */
export const localPet = reactive<{ emote: EmoteFrame | null; win: ComboFrame | null; pulse: number; sip: number }>({
  emote: null, win: null, pulse: 0, sip: 0,
});
const localPlayer = new EmotePlayer((f) => (localPet.emote = f), () => settings.emoteHoldMs);
const localWin = new TapCombo((f) => (localPet.win = f), WIN_MS);
let lastSent = 0;

// ---------------------------------------------------------------- poke
/** The server takes pokes (it lists "poke" in `joined.features`); older servers do not know the message. */
export const pokeOn = ref(false);
/** The server tells the room who drank water (it lists "drink"). */
export const drinkOn = ref(false);
/** Who just poked the own pet, for the bubble over it; null once it has closed. */
export const poked = ref<{ id: string; nick: string } | null>(null);
export const POKED_MS = 6000;
/**
 * The server's cooldowns (server/app/rooms.py, 3 s and 10 s), kept here too so a poke it would refuse is not sent;
 * the margin covers uneven delivery.
 */
export const POKE_MS = 3300;
export const POKE_SAME_MS = 10300;
let pokeAt = -Infinity;
const pokedAt = new Map<string, number>();
let pokedTimer: ReturnType<typeof setTimeout> | undefined;
/** A poke asked for inside a cooldown, waiting for it to end (pokeSoon). */
let pokeLater: ReturnType<typeof setTimeout> | undefined;

function showPoked(id: string, nick: string): void {
  poked.value = { id, nick };
  clearTimeout(pokedTimer);
  pokedTimer = setTimeout(() => (poked.value = null), POKED_MS);
}
export function closePoked(): void {
  clearTimeout(pokedTimer);
  poked.value = null;
}
function endPokes(): void {
  pokeOn.value = false;
  drinkOn.value = false;
  nameOn.value = false;
  clearTimeout(pokeLater);
  pokeLater = undefined;
  pokeAt = -Infinity;
  pokedAt.clear();
  closePoked();
}

/** Whether the pet of [m] offers a poke: another member, on a server that takes them, and not click-through. */
export function canPoke(m: Member): boolean {
  return pokeOn.value && !isMirrorWindow && !settings.clickThrough && !!youId.value && m.id !== youId.value && members.has(m.id);
}

/** How long until a poke to [id] is allowed; 0 or less when it is now. */
const pokeWait = (id: string, now: number) => Math.max(pokeAt + POKE_MS, (pokedAt.get(id) ?? -Infinity) + POKE_SAME_MS) - now;

/** Pokes [id] unless a cooldown says the server would refuse; returns whether it was sent. */
export function poke(id: string, now = Date.now()): boolean {
  const m = members.get(id);
  if (!m || !canPoke(m)) return false;
  if (pokeWait(id, now) > 0) return false;
  pokeAt = now;
  pokedAt.set(id, now);
  client.sendPoke(id);
  return true;
}

/** A poke key pressed: pokes [id] now, or once the cooldowns end, so a press that comes too early still lands. */
export function pokeSoon(id: string, now = Date.now()): void {
  clearTimeout(pokeLater);
  pokeLater = undefined;
  const wait = pokeWait(id, now);
  if (wait <= 0) poke(id, now);
  else pokeLater = setTimeout(() => { pokeLater = undefined; poke(id); }, wait);
}

// ---------------------------------------------------------------- drinking water
/** One drink every this often reaches the room (server/app/rooms.py DRINK_INTERVAL, 30 s, and a margin). */
export const DRINK_MS = 30_500;
let drankAt = -Infinity;

/** The player drank water after a reminder: a cup beside the own pet, and beside it on partners' desks. */
export function drank(now = Date.now()): void {
  localPet.sip += 1;
  if (isMirrorWindow || !drinkOn.value || !inRoom.value || now - drankAt < DRINK_MS) return;
  drankAt = now;
  client.sendDrink();
}

// ---------------------------------------------------------------- room name
/** The host may name the room (the server lists "name" in `joined.features`). */
export const nameOn = ref(false);

/** Host only: names the room, "" for none; the server trims and cuts it, and masks blocked words. */
export function setRoomName(name: string): void {
  if (isMirrorWindow) { void requestDesktop("setRoomName", name); return; }
  if (isHost.value && nameOn.value) client.sendRoomName(name.trim().slice(0, ROOM_NAME_MAX));
}

// ---------------------------------------------------------------- profiles
/** The server answers profile requests (it lists "profile" in `joined.features`); older servers do not. */
export const profileOn = ref(false);
/** The server takes one request per 300ms (server/app/rooms.py); the margin covers uneven delivery. */
export const PROFILE_GAP_MS = 500;
export const PROFILE_TIMEOUT_MS = 5000;
/** Requests on their way, by member id: one request answers everyone waiting for that member. */
const profileWaits = new Map<string, { waits: ((p: MemberProfile | null) => void)[]; timer: ReturnType<typeof setTimeout> }>();
let profileQueue: Promise<void> = Promise.resolve();
let profileSentAt = -Infinity;

function settleProfile(id: string, profile: MemberProfile | null): void {
  const entry = profileWaits.get(id);
  if (!entry) return;
  profileWaits.delete(id);
  clearTimeout(entry.timer);
  entry.waits.forEach((w) => w(profile));
}
function endProfiles(): void {
  profileOn.value = false;
  for (const id of [...profileWaits.keys()]) settleProfile(id, null);
}

/** Whether member [m]'s profile can be asked for: another member, on a server that answers. */
export function canProfile(m: Member): boolean {
  return profileOn.value && !!youId.value && m.id !== youId.value && members.has(m.id);
}

/** Panel or desk: member [id]'s showcase and progress; null when the server does not answer in time. */
export function loadProfile(id: string): Promise<MemberProfile | null> {
  if (isMirrorWindow) return requestDesktop<MemberProfile | null>("loadProfile", id).catch(() => null);
  const m = members.get(id);
  if (!m || !canProfile(m)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const entry = profileWaits.get(id);
    if (entry) {
      entry.waits.push(resolve);
      return;
    }
    profileWaits.set(id, { waits: [resolve], timer: setTimeout(() => settleProfile(id, null), PROFILE_TIMEOUT_MS) });
    // Sent one after another, never closer than the server allows.
    profileQueue = profileQueue.then(async () => {
      const wait = profileSentAt + PROFILE_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (!profileWaits.has(id)) return;
      profileSentAt = Date.now();
      client.sendProfile(id);
    });
  });
}

// ---------------------------------------------------------------- cheer
/** The server runs cheer rounds (it lists "cheer" in `joined.features`). */
export const cheerOn = ref(false);
/** The room's cheer bar; null until the server sends one (it sends none on joining a room with an empty bar). */
export const cheer = ref<CheerState | null>(null);
/** The last round finished while here, and the shards it gave this save (null when it was not paid). */
export const cheerDone = ref<{ round: number; got: number | null } | null>(null);
function endCheer(): void {
  cheerOn.value = false;
  cheer.value = null;
  cheerDone.value = null;
}

// ---------------------------------------------------------------- rock-paper-scissors
export const duel = ref<DuelState | null>(null);
let duelTimer: ReturnType<typeof setTimeout> | undefined;

/** The server has duels (its status says so) and this client may take part. */
export const duelOn = computed(() => inRoom.value && !!duelConfig.value && !!status.value?.duel);
/** An invite or a duel is under way. */
export const duelBusy = computed(() => duel.value?.phase === "invite" || duel.value?.phase === "throw");
/**
 * Invites are turned down: by the setting, and while the pet lets clicks through, as it could not answer them. The
 * server then turns dou dizhu invites down too, and keeps the save out of its queue.
 */
export const duelDnd = () => settings.duelDnd || settings.clickThrough;
/**
 * The words for [action] refused while invites are turned down (duelDnd). Click-through is named when it is on: the
 * player did not turn on anything called do-not-disturb, and could not tell what to turn off.
 */
export function dndRefusal(action: string): string {
  return `${settings.clickThrough ? "点击穿透" : "免打扰"}时不能${action}`;
}

/**
 * A server with main-site accounts takes bets (rock-paper-scissors, dou dizhu) only from saves linked to one, on every
 * side: without an account signed in, the keys say so before anything is sent. [accountLogin]: GET /api/info.
 */
export function betsNeedAccount(accountLogin: boolean | undefined): boolean {
  return !!accountLogin && !activeAccount();
}

/** Whether this save looks able to invite [m]: the server checks again, the other save's taps included. */
export function canDuel(m: Member): boolean {
  const mine = me.value;
  const s = status.value;
  const cfg = duelConfig.value;
  return duelOn.value && !!cfg && !!s && !!mine && !duelBusy.value && !settings.clickThrough &&
    m.id !== mine.id && !!m.uid && m.uid !== mine.uid && s.totals.taps >= cfg.minTaps &&
    cfg.stakes.some((x) => stakeOpen(x.bet));
}

/** A bet this save can pay, whose win keeps today's net win within the cap. */
export function stakeOpen(bet: number): boolean {
  const cfg = duelConfig.value;
  const stake = cfg?.stakes.find((x) => x.bet === bet);
  const s = status.value;
  return !!cfg && !!stake && !!s?.duel && s.shards >= bet && s.duel.net + stake.prize - stake.bet <= cfg.dailyWinCap;
}

function endDuel(): void {
  clearTimeout(duelTimer);
  duel.value = null;
}

/** Leaves the outcome up for a moment, then clears it (unless another duel took its place). */
function closeDuelLater(): void {
  clearTimeout(duelTimer);
  const shown = duel.value;
  duelTimer = setTimeout(() => { if (duel.value?.id === shown?.id) duel.value = null; }, DUEL_END_MS);
}

const countdown = (sec: number) => ({ sec, until: Date.now() + sec * 1000 });

function onDuelMessage(msg: DuelMessage): void {
  const you = youId.value;
  const d = duel.value;
  switch (msg.type) {
    case "duel_invite": {
      if (msg.from !== you && msg.to !== you) return;
      const otherId = msg.from === you ? msg.to : msg.from;
      const o = members.get(otherId);
      clearTimeout(duelTimer);
      duel.value = {
        id: msg.duel, other: { id: otherId, nick: o ? shownNick(o) : "", character: o?.character ?? "" },
        sent: msg.from === you, bet: msg.bet, prize: msg.prize, phase: "invite", answered: false, round: 0,
        ...countdown(msg.sec), hand: null, shown: null, won: false, reason: "",
      };
      return;
    }
    case "duel_start":
    case "duel_round":
      if (d?.id !== msg.duel) return;
      Object.assign(d, { phase: "throw", round: msg.round, hand: null, ...countdown(msg.sec) });
      if (msg.type === "duel_round") d.shown = { mine: msg.hands[you] ?? null, theirs: msg.hands[d.other.id] ?? null };
      else void reloadStatus(); // the bet is paid
      return;
    case "duel_result":
      // The whole room sees the prize go up over the winner's pet.
      if (msg.winner === you) localWin.add(msg.prize);
      else players.get(msg.winner)?.win.add(msg.prize);
      if (d?.id !== msg.duel) return;
      Object.assign(d, {
        phase: "result", won: msg.winner === you, shown: { mine: msg.hands[you] ?? null, theirs: msg.hands[d.other.id] ?? null },
      });
      closeDuelLater();
      void reloadStatus();
      return;
    case "duel_over":
      if (d?.id !== msg.duel) return;
      Object.assign(d, { phase: "over", reason: msg.reason });
      closeDuelLater();
      void reloadStatus(); // bets go back after idle rounds and draws
      return;
  }
}

/** Panel or desk: invite member [id] at [bet]. */
export function inviteDuel(id: string, bet: number): void {
  if (isMirrorWindow) { void requestDesktop("inviteDuel", id, bet); return; }
  const m = members.get(id);
  if (m && canDuel(m) && stakeOpen(bet)) {
    lastError.value = "";
    client.sendDuelInvite(id, bet);
  }
}

/** Desk only: answer the invite on screen. Turning it down closes it at once. */
export function answerDuel(accept: boolean): void {
  const d = duel.value;
  if (!d || d.sent || d.phase !== "invite" || d.answered) return;
  client.sendDuelAnswer(d.id, accept);
  if (accept) d.answered = true;
  else endDuel();
}

/** Desk only: throw a hand in the current round; the first one stands. */
export function throwHand(hand: Hand): void {
  const d = duel.value;
  if (!d || d.phase !== "throw" || d.hand) return;
  d.hand = hand;
  client.sendDuelThrow(d.id, hand);
}

// ---------------------------------------------------------------- dou dizhu
/**
 * Dou dizhu lives in stores/ddz.ts, which hears its messages and refusals through these and sends through sendDdz;
 * the room only carries them.
 */
export const ddzHooks: { message(msg: DdzMessage): void; refused(code: string): void } = { message() {}, refused() {} };
/** The server queues for dou dizhu tables across rooms (it lists "ddz_match" in `joined.features`). */
export const ddzMatchOn = ref(false);
/** The room's server takes emotes through a table (it lists "ddz_emote" in `joined.features`); older ones do not. */
export const ddzEmoteOn = ref(false);
/** The room's server lets members watch the room's games (it lists "ddz_watch" in `joined.features`). */
export const ddzWatchOn = ref(false);
/** The room keeps a playlist to listen to together (server feature "listen", asked for while the radio is on). */
export const listenOn = ref(false);
/** Listening together (radio/listen.ts) hears the room's playlist and clock through these. */
export const listenHooks: {
  onJoined?(room: string, on: boolean): void;
  onClosed?(): void;
  onState?(state: ListenState): void;
  onError?(code: ListenErrorCode): void;
  onClock?(serverMs: number, rttMs: number | null): void;
} = {};
/** The room's playlist as last heard, for listening together started after it came. */
export let lastListenState: ListenState | null = null;
export function sendListen(msg: ListenClientMessage): void {
  if (listenOn.value) client.sendListen(msg);
}
export function readRoomClock(): void {
  client.readClock();
}
/** Shows the words for refusal [code] where the room's errors show. */
export function showRoomError(code: string): void {
  lastError.value = errorText(code, "");
}
export function clearRoomError(): void {
  lastError.value = "";
}

/** Who this client is to the server, for a room join and for the dou dizhu connection's hello alike. */
export function helloInfo(): DdzHello {
  return {
    nick: settings.nick.trim() || "匿名小面包",
    character: settings.character,
    ...(settings.plate ? { plate: settings.plate } : {}),
    ...(activeAccount() ? { accountToken: activeAccount()!.token } : { token }),
    ...(duelDnd() ? { dnd: true } : {}),
  };
}

/** Desk only. */
export function sendDdz(msg: DdzClientMessage): void {
  lastError.value = "";
  client.sendDdz(msg);
}

/** Shards a game just paid member [id], shown over its pet for a moment (the own pet's on every desk). */
export function showWin(id: string, shards: number): void {
  if (id === youId.value) localWin.add(shards);
  else players.get(id)?.win.add(shards);
}

/** Count a tap (key press or click). Only the number is ever sent. */
export function registerTap(): void {
  if (!inRoom.value) return;
  // Timed moves gather taps along with the poses (RoomClient).
  if (client.timedMoves) client.sendTap(1);
  else batcher.add(1);
}

export function syncMotion(pose: PetMotion): void {
  if (!isMirrorWindow && inRoom.value) motionSender.update(pose);
}

/**
 * Play an emote on the local pet and send it to the room ([toRoom]; a dou dizhu table sends its own). Only owned
 * emotes can be sent.
 */
export function sendEmote(name: string, now = Date.now(), toRoom = true): boolean {
  if (isMirrorWindow) {
    void requestDesktop("sendEmote", name, now, toRoom);
    return true;
  }
  if (!ownsEmote(name, collection.owned)) return false;
  if (now - lastSent < SEND_INTERVAL_MS) return false;
  lastSent = now;
  localPlayer.play(name);
  if (inRoom.value && toRoom) client.sendEmote(name);
  return true;
}

export function setBatchMs(ms: number): void {
  batcher.flush();
  batcher = new TapBatcher((n) => client.sendTap(n), ms);
}

export async function createRoom(): Promise<string> {
  if (isMirrorWindow) return requestDesktop("createRoom");
  if (STANDALONE) throw new Error("单机版不能联机");
  const base = settings.serverUrl;
  const res = await serverFetch(`${toHttpBase(base)}/rooms`, { method: "POST" });
  if (!res.ok) throw new Error(`服务器返回 ${res.status}`);
  const data = (await res.json()) as { room: string };
  if (base !== settings.serverUrl) throw new Error("服务器已切换，请重新创建房间");
  return data.room;
}

/**
 * Join [room], replacing any room joined or being joined. [opts.rejoin]: this is the join that goes back to the room
 * of the last run (rejoinOnStart): a refusal of it is not shown. Any other join shows why it was refused.
 * [opts.onlyOpen]: go only into a room that has members, and make none (a room of the public list).
 */
export function joinRoom(room: string, opts: { rejoin?: boolean; onlyOpen?: boolean } = {}): void {
  if (isMirrorWindow) { void requestDesktop("joinRoom", room, opts); return; }
  const id = room.trim();
  if (!id || STANDALONE) return;
  rejoining = !!opts.rejoin;
  onlyOpen = !!opts.onlyOpen;
  lastError.value = "";
  batcher.clear();
  motionSender.clear();
  settings.lastRoom = id;
  // Set again once the room lets this desk in.
  settings.rejoinRoom = "";
  roomId.value = id;
  client.join(settings.serverUrl, {
    room: id,
    ...helloInfo(),
    ...(shownStatus.value ? { status: shownStatus.value } : {}),
    ...(onlyOpen ? { onlyOpen: true } : {}),
    ddz: true,
    ddzMatch: true,
    ddzWatch: true,
    // The room's playlist (listening together) comes whether the radio is on or not; servers before it ignore this.
    listen: true,
  });
}

export function leaveRoom(): void {
  if (isMirrorWindow) { void requestDesktop("leaveRoom"); return; }
  rejoining = false;
  settings.rejoinRoom = "";
  batcher.clear();
  motionSender.clear();
  client.leave();
  roomId.value = "";
}

// ---------------------------------------------------------------- back into the room on start
/** The join under way is the one rejoinOnStart sent, and the room has not answered it yet; a refusal of it is not
 * shown. Each joinRoom sets it for its own join. */
let rejoining = false;
/** The join under way is an onlyOpen one, and the room has not answered it yet. */
let onlyOpen = false;
let rejoinStarted = false;

/**
 * Desk only, once a run, with the online page's switch on (settings.autoRejoin): the room the save was in when the
 * app last closed is joined again, quietly, once the terms are agreed and the server answers, also when nobody is in
 * it: the join makes it again, and the server gives back what it kept of it. A refused join forgets the room; a run
 * that never reaches the server keeps it for the next start. With the switch off the room is still noted, for a start
 * after it is turned on.
 */
export function rejoinOnStart(): void {
  if (STANDALONE || isMirrorWindow || rejoinStarted) return;
  rejoinStarted = true;
  if (!settings.autoRejoin) return;
  const ready = () => agreed.value && online.value;
  if (ready()) { rejoinLast(); return; }
  const stop = watch(ready, (ok) => {
    if (!ok) return;
    stop();
    rejoinLast();
  });
}

function rejoinLast(): void {
  const id = settings.rejoinRoom;
  // A room joined meanwhile wins, and so does the switch turned off.
  if (!id || roomId.value || !settings.autoRejoin) return;
  writeLog("room", "rejoin");
  joinRoom(id, { rejoin: true });
}

/** Host only: list the room publicly or take it off the list. */
export function setRoomPublic(isPublic: boolean): void {
  if (isMirrorWindow) { void requestDesktop("setRoomPublic", isPublic); return; }
  if (isHost.value) client.sendSetPublic(isPublic);
}

/** Host only: remove a member; their save cannot come back until the room closes. */
export function kickMember(id: string): void {
  if (isMirrorWindow) { void requestDesktop("kickMember", id); return; }
  if (isHost.value && id !== youId.value && members.has(id)) client.sendKick(id);
}

/** An entry of `GET /rooms` the page can show; anything else from the server is dropped. */
function isPublicRoom(r: unknown): r is PublicRoom {
  const x = r as Partial<PublicRoom> | null;
  return !!x && typeof x === "object" && typeof x.room === "string" && !!x.host && typeof x.host === "object" &&
    typeof x.host.nick === "string" && typeof x.host.character === "string" &&
    typeof x.members === "number" && Number.isFinite(x.members) && typeof x.max === "number" && Number.isFinite(x.max);
}

/**
 * Fetch the public room list. A server without one (404/405) sets it to null, which hides the list;
 * any other failure keeps what was shown ("failed" the first time), so it can be retried.
 * A server with account login lists rooms only for a signed-in account: without one nothing is requested, and the
 * account token goes only to the server it was signed in on. A 401 counts as signed out.
 */
export async function loadPublicRooms(): Promise<void> {
  if (isMirrorWindow) return requestDesktop("loadPublicRooms").catch(() => {});
  if (STANDALONE) return;
  const base = settings.serverUrl;
  const http = toHttpBase(base);
  const session = activeAccount();
  // A failed request keeps what was shown: the rooms, or the sign-in key while signed out.
  let list: PublicRooms = Array.isArray(publicRooms.value) ? publicRooms.value
    : publicRooms.value === "signin" && !session ? "signin" : "failed";
  let signedOut = false;
  try {
    if (!session && (await new Api(() => http, () => token).info().catch(() => null))?.accountLogin) list = "signin";
    else {
      const res = await serverFetch(`${http}/rooms`, session ? { headers: authHeaders({ bearer: session.token }) } : undefined);
      if (res.status === 404 || res.status === 405) list = null;
      else if (res.status === 401) {
        list = "signin";
        const code = ((await res.json().catch(() => null)) as { detail?: { code?: string } } | null)?.detail?.code;
        if (session && code === "account_expired" && account.value?.token === session.token) {
          await setAccount(null);
          signedOut = true;
        }
      } else if (res.ok) {
        const data = (await res.json()) as { rooms?: unknown };
        if (Array.isArray(data.rooms)) {
          // A name that is not text is dropped; servers before names send none.
          list = data.rooms.filter(isPublicRoom).map(({ name, ...r }) => (typeof name === "string" ? { ...r, name } : r));
        }
      }
    }
  } catch {
    /* unreachable for now: keep the list */
  }
  // A sign-in or sign-out during the request reloads the list; this answer is then out of date.
  if (base === settings.serverUrl && (signedOut || activeAccount()?.token === session?.token)) publicRooms.value = list;
}

/** Push profile changes (character / nick / name plate / status) to the room. */
export function syncProfile(patch: ProfilePatch): void {
  client.sendState({ ...patch, ...(patch.nick !== undefined ? { nick: patch.nick.trim() || "匿名小面包" } : {}) });
}

// Rooms listed for one account are not shown after it signs out; the page asks again.
watch(() => account.value?.token, () => { if (!isMirrorWindow) publicRooms.value = null; }, { flush: "sync" });
watch(() => [settings.serverUrl, saveCode.value, account.value?.token] as const, ([url], [previousUrl]) => {
  if (isMirrorWindow) return;
  if (url !== previousUrl) {
    leaveRoom();
    lastError.value = "";
    publicRooms.value = null;
    return;
  }
  const previous = roomId.value;
  // A join going back to the last room, or from the public list, that has not been answered yet stays one.
  const opts = { rejoin: rejoining, onlyOpen };
  leaveRoom();
  if (previous) joinRoom(previous, opts);
}, { flush: "sync" });
watch(() => settings.character, (character) => { if (!isMirrorWindow) syncProfile({ character }); }, { flush: "sync" });
watch(() => settings.nick, (nick) => { if (!isMirrorWindow) syncProfile({ nick }); }, { flush: "sync" });
watch(() => settings.plate, (plate) => { if (!isMirrorWindow) syncProfile({ plate }); }, { flush: "sync" });
// With the nick, which servers from before statuses need in a state. The status is the chosen one, or away by itself.
watch(shownStatus, (status) => { if (!isMirrorWindow) syncProfile({ nick: settings.nick, status }); }, { flush: "sync" });
watch(() => settings.batchMs, (ms) => { if (!isMirrorWindow) setBatchMs(ms); });
// Told to the server whenever in a room, duels or not: dou dizhu invites and calls read it too. The next join carries
// it either way.
watch(duelDnd, (on) => { if (!isMirrorWindow) client.setDnd(on, inRoom.value); }, { flush: "sync" });
