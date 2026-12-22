import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, type ComputedRef, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { TERMS_VERSION } from "../legal";
import { MAX_ROOM_SIZE, type Member, type PublicRoom, type RoomInfo } from "../net/protocol";
import type { WsLike } from "../net/RoomClient";
import type { RecentRoom } from "../recentRooms";
import { ddzLive } from "../stores/ddz";
import { setEconomy } from "../stores/economy";
import { status } from "../stores/player";
import { joinRoom, leaveRoom, memberKey, members, publicRooms, roomId } from "../stores/room";
import { settings, togglePartnerHidden } from "../stores/settings";
import { exampleEconomy } from "../test/economy";
import { APP_VERSION } from "../version";
import OnlinePage from "./OnlinePage.vue";

class Socket implements WsLike {
  static all: Socket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: WsLike["onopen"] = null;
  onmessage: WsLike["onmessage"] = null;
  onclose: WsLike["onclose"] = null;
  onerror: WsLike["onerror"] = null;
  constructor(public url: string) { Socket.all.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  open() { this.readyState = 1; this.onopen?.({}); }
  close() { this.readyState = 3; this.onclose?.({}); }
  recv(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }); }
}

interface OnlineBindings {
  roomsOpen: Ref<boolean>;
  switchTo: Ref<PublicRoom | null>;
  recentOtherRooms: ComputedRef<RecentRoom[]>;
  openRooms: () => void;
  pickRecentRoom: (id: string) => void;
  switchRoom: () => void;
  petHidden: (m: Member) => boolean;
}

const TEST_SERVER = "http://127.0.0.1:8010";

beforeEach(() => {
  Socket.all = [];
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.endsWith("/api/info")) return { ok: true, status: 200, json: async () => ({ accountLogin: false }) };
    if (url.endsWith("/rooms")) return { ok: true, status: 200, json: async () => ({ rooms: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  }));
  settings.serverUrl = TEST_SERVER;
  settings.termsAgreed = TERMS_VERSION;
  settings.statementSeen = APP_VERSION;
  settings.nick = "";
  settings.hideNicks = false;
  settings.recentRooms = [];
  settings.hiddenPartners = [];
  setEconomy(exampleEconomy);
  leaveRoom();
  publicRooms.value = null;
  ddzLive.value = {};
  status.value = null;
});

afterEach(() => {
  leaveRoom();
  publicRooms.value = null;
  ddzLive.value = {};
  status.value = null;
  settings.recentRooms = [];
  settings.hiddenPartners = [];
  vi.unstubAllGlobals();
});

function enterRoom(opts: {
  room?: string;
  you?: string;
  members?: Member[];
  info?: RoomInfo;
  features?: string[];
  recentRooms?: RecentRoom[];
} = {}) {
  if (opts.recentRooms) settings.recentRooms = opts.recentRooms;
  const room = opts.room ?? "room-now";
  const you = opts.you ?? "me";
  const list: Member[] = opts.members ?? [
    { id: you, uid: "u-me", nick: "我自己", character: "嘉然", taps: 10 },
    { id: "p1", uid: "u-p1", nick: "小贝", character: "贝拉", taps: 25 },
  ];
  joinRoom(room);
  const socket = Socket.all.at(-1)!;
  socket.open();
  socket.recv({
    type: "joined",
    room,
    you,
    members: list,
    ...(opts.info ? { info: opts.info } : {}),
    ...(opts.features ? { features: opts.features } : {}),
  });
  return socket;
}

async function renderPage(prepare?: (b: OnlineBindings) => void) {
  let bindings!: OnlineBindings;
  const Wrapped = {
    ...OnlinePage,
    setup(props: Record<string, unknown>, ctx: unknown) {
      bindings = OnlinePage.setup!(props as never, ctx as never) as unknown as OnlineBindings;
      prepare?.(bindings);
      return bindings;
    },
  };
  const ssrCtx: { teleports?: Record<string, string> } = {};
  const html = await renderToString(createSSRApp(Wrapped as never), ssrCtx);
  // Flush microtasks started by loadInfo / refreshList while fetch is still stubbed.
  await Promise.resolve();
  await Promise.resolve();
  return { html, modal: ssrCtx.teleports?.[".panel-overlay"] ?? "", bindings };
}

describe("OnlinePage public rooms", () => {
  it("offers a retry when the list did not load, and 暂无 only for a list with no rooms", async () => {
    publicRooms.value = "failed";
    const failed = (await renderPage()).html;
    expect(failed).toContain("公开房间加载失败");
    expect(failed).toContain("重试");
    expect(failed).not.toContain("暂无");
    publicRooms.value = [];
    const empty = (await renderPage()).html;
    expect(empty).toContain("暂无");
    expect(empty).not.toContain("公开房间加载失败");
  });
});

describe("OnlinePage ticket public badge and switcher button", () => {
  it("shows read-only 已公开 badge for non-host in a public room and labels switcher button 切换房间", async () => {
    enterRoom({ info: { host: "p1", public: true } });
    const { html } = await renderPage();
    expect(html).toMatch(/<span class="ui-tag"[^>]*>已公开<\/span>/);
    expect(html).not.toContain('class="public"');
    expect(html).toContain('aria-label="切换房间"');
    expect(html).toContain('title="切换房间"');
  });

  it("shows neither 已公开 nor public toggle for non-host in a private room", async () => {
    enterRoom({ info: { host: "p1", public: false } });
    const { html } = await renderPage();
    expect(html).not.toContain("已公开");
    expect(html).not.toContain('class="public"');
  });

  it("keeps the public toggle switch instead of read-only tag for the host", async () => {
    enterRoom({ info: { host: "me", public: true } });
    const { html } = await renderPage();
    expect(html).toContain('class="public"');
    expect(html).not.toMatch(/<span class="ui-tag"[^>]*>已公开<\/span>/);
  });
});

describe("OnlinePage in-room switcher dialog", () => {
  it("renders recent rooms excluding current roomId and confirms before switching", async () => {
    enterRoom({
      room: "room-now",
      info: { host: "p1", public: true },
      recentRooms: [
        { room: "room-old-1", name: "茶话会", at: 2000 },
        { room: "room-old-2", at: 1000 },
      ],
    });

    const { modal, bindings } = await renderPage((b) => {
      b.openRooms();
    });
    expect(bindings.recentOtherRooms.value.map((r) => r.room)).toEqual(["room-old-1", "room-old-2"]);
    expect(modal).toContain('aria-label="切换房间"');
    expect(modal).toContain(">切换房间</h3>");
    expect(modal).toContain('class="room-dialog ui-scroll"');
    expect(modal).toMatch(/<span[^>]*>加入过<\/span>/);
    expect(modal).toContain("茶话会");
    expect(modal).toContain("room-old-2");
    expect(modal).not.toContain("room-now");
    expect(modal).toMatch(/<span[^>]*>公开房间<\/span>/);

    const { modal: confirmModal, bindings: confirmBindings } = await renderPage((b) => {
      b.openRooms();
      b.pickRecentRoom("room-old-1");
    });
    expect(confirmBindings.switchTo.value).toMatchObject({
      room: "room-old-1",
      name: "茶话会",
      members: 0,
      max: MAX_ROOM_SIZE,
    });
    expect(confirmModal).toContain("离开当前房间并加入？");

    confirmBindings.switchRoom();
    expect(confirmBindings.roomsOpen.value).toBe(false);
    expect(confirmBindings.switchTo.value).toBeNull();
    expect(roomId.value).toBe("room-old-1");
  });

  it("hides the 加入过 section when no other recent rooms exist", async () => {
    enterRoom({ room: "room-only", info: { host: "p1", public: false } });
    const { modal, bindings } = await renderPage((b) => {
      b.openRooms();
    });
    expect(bindings.recentOtherRooms.value).toEqual([]);
    expect(modal).not.toMatch(/<span[^>]*>加入过<\/span>/);
    expect(modal).toMatch(/<span[^>]*>公开房间<\/span>/);
  });
});

describe("OnlinePage member desk pet visibility toggle", () => {
  it("renders per-member visibility toggle for all other members and updates settings.hiddenPartners", async () => {
    enterRoom({
      info: { host: "p1", public: false },
      members: [
        { id: "me", uid: "u-me", nick: "我自己", character: "嘉然", taps: 10 },
        { id: "p1", uid: "u-p1", nick: "小贝", character: "贝拉", taps: 25 },
        { id: "p2", uid: null, nick: "游客", character: "乃琳", taps: 5 },
      ],
    });
    const p1 = members.get("p1")!;
    const p2 = members.get("p2")!;

    const before = await renderPage();
    expect(before.bindings.petHidden(p1)).toBe(false);
    expect(before.html.match(/class="acts"/g)).toHaveLength(2);
    expect(before.html).toContain('title="隐藏桌宠"');
    expect(before.html).toContain('aria-label="隐藏桌宠"');
    expect(before.html).toContain('aria-pressed="false"');
    expect(before.html).not.toContain("pet-hidden");

    expect(togglePartnerHidden(memberKey(p1))).toBe(true);
    expect(settings.hiddenPartners).toEqual(["u-p1"]);

    const hidden = await renderPage();
    expect(hidden.bindings.petHidden(p1)).toBe(true);
    expect(hidden.bindings.petHidden(p2)).toBe(false);
    expect(hidden.html).toMatch(/<li class="(?:pet-hidden member|member pet-hidden)"/);
    expect(hidden.html).toMatch(/<span class="pet-off"[^>]*>已隐藏<\/span>/);
    expect(hidden.html).toContain('title="显示桌宠"');
    expect(hidden.html).toContain('aria-label="显示桌宠"');
    expect(hidden.html).toContain('aria-pressed="true"');
    expect(hidden.html).toContain("M3 3l18 18"); // eye-off icon path

    expect(togglePartnerHidden(memberKey(p2))).toBe(true);
    expect(settings.hiddenPartners).toEqual(["u-p1", "nick:游客"]);

    expect(togglePartnerHidden(memberKey(p1))).toBe(false);
    expect(settings.hiddenPartners).toEqual(["nick:游客"]);
    const restored = await renderPage();
    expect(restored.bindings.petHidden(p1)).toBe(false);
  });

  it("uses the tv icon for watching a dou dizhu game alongside the eye pet-visibility toggle", async () => {
    const socket = enterRoom({
      info: { host: "p1", public: false },
      features: ["ddz_watch"],
      members: [
        { id: "me", uid: "u-me", nick: "我自己", character: "嘉然", taps: 10 },
        { id: "p1", uid: "u-p1", nick: "小贝", character: "贝拉", taps: 25 },
      ],
    });
    status.value = {
      player: "u-me",
      totals: { taps: 10000 },
      income: { taps: 0, day: "2026-11-30" },
      shards: 500,
      ddz: { net: 0 },
    } as never;
    socket.recv({ type: "ddz_live", table: "t1", ids: ["p1", "p2", "p3"], on: true, base: 10 });

    const { html } = await renderPage();
    expect(html).toContain('title="隐藏桌宠"');
    expect(html).toContain('title="观战"');
    // Watch button uses tv icon, while visibility toggle uses eye icon (only one eye icon in the row).
    expect(html).toContain("M10.5 10.5v5l4-2.5z"); // tv icon path
    expect(html.match(/M10 12a2 2 0 1 0 4 0a2 2 0 0 0-4 0/g)).toHaveLength(1); // eye icon path once
  });
});
