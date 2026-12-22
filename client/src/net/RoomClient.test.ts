import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "../version";
import { RoomClient, type RoomEvents, type WsLike } from "./RoomClient";

class FakeWs implements WsLike {
  static all: FakeWs[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: WsLike["onopen"] = null;
  onmessage: WsLike["onmessage"] = null;
  onclose: WsLike["onclose"] = null;
  onerror: WsLike["onerror"] = null;
  constructor(public url: string) {
    FakeWs.all.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close() {
    this.readyState = 3;
    this.onclose?.({});
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  recv(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

function setup() {
  const ev = {
    onConnState: vi.fn(),
    onJoined: vi.fn(),
    onRoomInfo: vi.fn(),
    onMemberJoined: vi.fn(),
    onMemberLeft: vi.fn(),
    onTap: vi.fn(),
    onMotion: vi.fn(),
    onEmote: vi.fn(),
    onPoke: vi.fn(),
    onDrink: vi.fn(),
    onProfile: vi.fn(),
    onCheer: vi.fn(),
    onCheerDone: vi.fn(),
    onScratch: vi.fn(),
    onState: vi.fn(),
    onDuel: vi.fn(),
    onError: vi.fn(),
  } satisfies RoomEvents;
  const c = new RoomClient(ev, {
    createSocket: (u) => new FakeWs(u),
    pingMs: 1000,
    baseDelayMs: 100,
    maxDelayMs: 1000,
  });
  return { c, ev };
}

const INFO = { room: "r", nick: "n", character: "嘉然" };

describe("RoomClient", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWs.all = [];
  });
  afterEach(() => vi.useRealTimers());

  it("sends a poke as its own message", () => {
    const { c } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "joined", room: "r", you: "me", members: [], features: ["poke"] });
    c.sendPoke("x");
    expect(ws.sent.at(-1)).toEqual({ type: "poke", id: "x" });
  });

  it("asks for a profile and hands the answer on", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "joined", room: "r", you: "me", members: [], features: ["poke", "profile"] });
    c.sendProfile("x");
    expect(ws.sent.at(-1)).toEqual({ type: "profile", id: "x", showcase: 5, photos: true });
    const progress = { cards: [2, 85], emotes: [20, 495], skins: [0, 9] };
    ws.recv({ type: "profile", id: "x", showcase: ["c1", "photo:s1/a-1"], progress });
    expect(ev.onProfile).toHaveBeenLastCalledWith("x", { showcase: ["c1", "photo:s1/a-1"], progress });
    ws.recv({ type: "profile", id: "y", showcase: [], progress: null });
    expect(ev.onProfile).toHaveBeenLastCalledWith("y", { showcase: [], progress: null });
  });

  it("hands on the cheer bar and finished rounds", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    const empty = { target: 600, minShare: 50, total: 0, shares: {}, count: 0, reward: 20, rounds: 0 };
    ws.recv({ type: "joined", room: "r", you: "me", members: [], features: ["cheer"], cheer: empty });
    expect(ev.onCheer).toHaveBeenLastCalledWith(empty);
    const state = { target: 600, minShare: 50, total: 300, shares: { me: 200, x: 100 }, count: 2, reward: 20, rounds: 2 };
    ws.recv({ type: "cheer", ...state });
    expect(ev.onCheer).toHaveBeenLastCalledWith(state);
    ws.recv({ type: "cheer_done", round: 3, rewards: { me: 30, x: 0 } });
    expect(ev.onCheerDone).toHaveBeenLastCalledWith(3, { me: 30, x: 0 });
  });

  it("connects to /ws, joins on open and dispatches events", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    expect(ws.url).toBe(`ws://h:1/ws?v=${APP_VERSION}`);
    ws.open();
    expect(ws.sent[0]).toEqual({ type: "join", ...INFO, motionVersion: 5 });
    ws.recv({ type: "joined", room: "r", you: "me", members: [] });
    // A server without the list offers nothing beyond the 1.1 messages.
    expect(ev.onJoined).toHaveBeenCalledWith("r", "me", [], []);
    ws.recv({ type: "joined", room: "r", you: "me", members: [], features: ["poke"] });
    expect(ev.onJoined).toHaveBeenLastCalledWith("r", "me", [], ["poke"]);
    ws.recv({ type: "poke", from: "x", to: "me" });
    expect(ev.onPoke).toHaveBeenLastCalledWith("x", "me", false);
    ws.recv({ type: "poke", from: "x", to: "me", quiet: true });
    expect(ev.onPoke).toHaveBeenLastCalledWith("x", "me", true);
    ws.recv({ type: "drink", id: "x" });
    expect(ev.onDrink).toHaveBeenCalledWith("x");
    ws.recv({ type: "tap", id: "x", count: 3, total: 9 });
    expect(ev.onTap).toHaveBeenCalledWith("x", 3, 9);
    ws.recv({ type: "motion_batch", motions: [
      { id: "x", dx: 3, dy: -2, keyDown: false, left: false, right: false },
      { id: "y", dx: 9, dy: 1, keyDown: true, left: true, right: false },
    ] });
    expect(ev.onMotion).toHaveBeenCalledWith("x", { dx: 3, dy: -2, keyDown: false, left: false, right: false });
    expect(ev.onMotion).toHaveBeenCalledWith("y", { dx: 9, dy: 1, keyDown: true, left: true, right: false });
    c.sendTap(2);
    c.sendEmote("thumbup");
    // A server from before packed motion keeps getting whole poses and no subscriptions.
    c.subscribeMotion(["x"]);
    c.sendMotion({ dx: 1.5, dy: 0, keyDown: true, left: false, right: false });
    expect(ws.sent.slice(1)).toEqual([
      { type: "tap", count: 2 },
      { type: "emote", emote: "thumbup" },
      { type: "motion", dx: 1.5, dy: 0, keyDown: true, left: false, right: false },
    ]);
  });

  it("speaks packed motion with a server that offers it: changed fields out, subscribed members in", () => {
    const { c, ev } = setup();
    const still = { dx: 0, dy: 0, keyDown: false, left: false, right: false };
    c.subscribeMotion(["y", "x", "x"]);
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "joined", room: "r", you: "me", motionVersion: 2, members: [
      { id: "x", nick: "x", character: "嘉然", taps: 0, motion: { ...still, dx: 2, left: true } },
    ] });
    // The interest named before the room was joined is sent once it is.
    expect(ws.sent.slice(1)).toEqual([{ type: "motion_subscribe", ids: ["x", "y"] }]);
    c.subscribeMotion(["x", "y"]);
    c.sendMotion({ ...still, dx: 1.25 });
    c.sendMotion({ ...still, dx: 1.25 });
    c.sendMotion({ ...still, dx: 1.25, dy: -3, right: true });
    c.subscribeMotion([]);
    expect(ws.sent.slice(2)).toEqual([
      { type: "pose", x: 5, y: 0, b: 0 }, { type: "pose", y: -12, b: 4 }, { type: "motion_subscribe", ids: [] },
    ]);
    // Absent fields keep what the member's last pose held, starting from the one in `joined`.
    ws.recv({ type: "motion_delta", motions: [{ id: "x", y: 6 }] });
    expect(ev.onMotion).toHaveBeenLastCalledWith("x", { ...still, dx: 2, dy: 1.5, left: true });
    ws.recv({ type: "motion_edge", id: "x", b: 1 });
    expect(ev.onMotion).toHaveBeenLastCalledWith("x", { ...still, dx: 2, dy: 1.5, keyDown: true });
    ws.recv({ type: "motion_snapshot", motions: [{ id: "y", x: -80, y: 80, b: 6 }] });
    expect(ev.onMotion).toHaveBeenLastCalledWith("y", { dx: -20, dy: 20, keyDown: false, left: true, right: true });
    // A batch of edges is played in order, the same member possibly more than once.
    ev.onMotion.mockClear();
    ws.recv({ type: "motion_edges", edges: [{ id: "x", b: 0 }, { id: "y", b: 0 }, { id: "x", x: 4, b: 2 }] });
    expect(ev.onMotion.mock.calls).toEqual([
      ["x", { ...still, dx: 2, dy: 1.5 }],
      ["y", { dx: -20, dy: 20, keyDown: false, left: false, right: false }],
      ["x", { ...still, dx: 1, dy: 1.5, left: true }],
    ]);
    // A room tick: its motions in order, then each member's taps.
    ev.onMotion.mockClear();
    ev.onTap.mockClear();
    ws.recv({ type: "room_tick", motions: [{ id: "x", b: 1 }, { id: "x", x: 8 }],
      taps: [{ id: "x", count: 3, total: 10 }, { id: "me", count: 1, total: 4 }] });
    expect(ev.onMotion.mock.calls).toEqual([
      ["x", { ...still, dx: 1, dy: 1.5, keyDown: true }],
      ["x", { ...still, dx: 2, dy: 1.5, keyDown: true }],
    ]);
    expect(ev.onTap.mock.calls).toEqual([["x", 3, 10], ["me", 1, 4]]);
    // A new connection starts over: everything is said again.
    ws.close();
    vi.advanceTimersByTime(400);
    const next = FakeWs.all[1];
    next.open();
    next.recv({ type: "joined", room: "r", you: "me", motionVersion: 2, members: [] });
    c.sendMotion({ ...still, dx: 1.25, dy: -3, right: true });
    expect(next.sent.slice(1)).toEqual([{ type: "pose", x: 5, y: -12, b: 4 }]);
    c.subscribeMotion(["x"]);
    expect(next.sent.at(-1)).toEqual({ type: "motion_subscribe", ids: ["x"] });
  });

  it("gathers 250ms of poses and taps into one timed message, and plays the room's at their times", () => {
    const { c, ev } = setup();
    const still = { dx: 0, dy: 0, keyDown: false, left: false, right: false };
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "joined", room: "r", you: "me", motionVersion: 5, members: [] });
    c.sendMotion({ ...still, keyDown: true });
    c.sendTap(1);
    vi.advanceTimersByTime(80);
    c.sendMotion(still);
    c.sendTap(1);
    vi.advanceTimersByTime(169);
    expect(ws.sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(ws.sent.slice(1)).toEqual([{ type: "moves", poses: [[0, 0, 0, 1], [80, 0, 0, 0]], taps: 2 }]);
    // The next message is timed from its own first pose; one without taps does not name them.
    vi.advanceTimersByTime(500);
    c.sendMotion({ ...still, dx: 1.25, dy: -3 });
    vi.advanceTimersByTime(250);
    expect(ws.sent.at(-1)).toEqual({ type: "moves", poses: [[0, 5, -12, 0]] });
    // More poses than fit: the newest stays.
    for (let i = 0; i < 30; i++) c.sendMotion({ ...still, dx: i / 4 });
    vi.advanceTimersByTime(250);
    const poses = ws.sent.at(-1)!.poses as number[][];
    expect(poses).toHaveLength(24);
    expect(poses.at(-1)).toEqual([0, 29, 0, 0]);

    const heard = performance.now();
    const played: [number, string, unknown][] = [];
    ev.onMotion.mockImplementation((id, pose) => { played.push([performance.now() - heard, id, pose]); });
    ev.onTap.mockImplementation((id, count, total) => { played.push([performance.now() - heard, id, [count, total]]); });
    ws.recv({ type: "room_moves", moves: [
      { id: "x", poses: [[100, 0, 0, 1], [300, 4, 0, 0]], taps: 2, total: 9 }, { id: "me", taps: 1, total: 4 },
    ] });
    vi.advanceTimersByTime(600);
    // On the 50ms steps, so up to one step after their time.
    const step = (ms: number) => Math.ceil((heard + ms) / 50) * 50 - heard;
    expect(played).toEqual([
      [step(0), "me", [1, 4]], [step(100), "x", [2, 9]], [step(100), "x", { ...still, keyDown: true }],
      [step(300), "x", { ...still, dx: 1 }],
    ]);

    ws.recv({ type: "pong" });
    // A message that came late: the member's moves stay in order. One who left is not moved any more.
    played.length = 0;
    ws.recv({ type: "room_moves", moves: [{ id: "x", poses: [[400, 0, 0, 1]] }, { id: "y", poses: [[400, 0, 0, 1]] }] });
    ws.recv({ type: "room_moves", moves: [{ id: "x", poses: [[0, 0, 0, 0]] }] });
    ws.recv({ type: "member_left", id: "y" });
    vi.advanceTimersByTime(600);
    expect(played.map(([, id, pose]) => [id, pose])).toEqual([["x", { ...still, keyDown: true }], ["x", still]]);

    // Nothing gathered or waiting outlives the connection.
    played.length = 0;
    ws.recv({ type: "room_moves", moves: [{ id: "x", poses: [[200, 0, 0, 1]] }] });
    c.sendTap(1);
    const sent = ws.sent.length;
    ws.close();
    vi.advanceTimersByTime(1000);
    expect(played).toEqual([]);
    expect(ws.sent).toHaveLength(sent);
  });

  it("asks the 1.1.4 server, which refuses motion versions above 2, for version 2 instead", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    expect(ws.sent[0]).toEqual({ type: "join", ...INFO, motionVersion: 5 });
    ws.recv({ type: "error", code: "bad_message", message: "invalid message" });
    expect(ws.sent[1]).toEqual({ type: "join", ...INFO, motionVersion: 2 });
    expect(ev.onError).not.toHaveBeenCalled();
    ws.recv({ type: "joined", room: "r", you: "me", motionVersion: 2, members: [] });
    expect(ev.onJoined).toHaveBeenCalled();
    // A reconnect to the same server asks for 2 straight away.
    ws.close();
    vi.advanceTimersByTime(400);
    FakeWs.all[1].open();
    expect(FakeWs.all[1].sent[0]).toEqual({ type: "join", ...INFO, motionVersion: 2 });
    // Refused again at 2, the join is given up as before.
    FakeWs.all[1].recv({ type: "error", code: "bad_message", message: "invalid message" });
    expect(ev.onError).toHaveBeenCalledWith("bad_message", "invalid message");
    expect(FakeWs.all[1].sent.filter((m) => m.type === "join")).toHaveLength(1);
  });

  it("reconnects with backoff and re-joins the room", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    FakeWs.all[0].open();
    FakeWs.all[0].close(); // connection drops
    expect(ev.onConnState).toHaveBeenLastCalledWith("reconnecting");
    expect(FakeWs.all).toHaveLength(1);
    vi.advanceTimersByTime(400);
    expect(FakeWs.all).toHaveLength(2);
    FakeWs.all[1].open();
    expect(FakeWs.all[1].sent[0]).toEqual({ type: "join", ...INFO, motionVersion: 5 });
  });

  it("leave() stops reconnecting", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    FakeWs.all[0].open();
    c.leave();
    expect(ev.onConnState).toHaveBeenLastCalledWith("idle");
    vi.advanceTimersByTime(60000);
    expect(FakeWs.all).toHaveLength(1);
  });

  it("room_full is final: no reconnect, error surfaced", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "error", code: "room_full", message: "" });
    expect(ev.onError).toHaveBeenCalledWith("room_full", "");
    vi.advanceTimersByTime(60000);
    expect(FakeWs.all).toHaveLength(1);
  });

  it("forces a reconnect when pongs stop arriving", () => {
    const { c } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    vi.advanceTimersByTime(1000); // ping #1 sent
    expect(ws.sent.some((m) => m.type === "ping")).toBe(true);
    vi.advanceTimersByTime(1000); // no pong -> close
    expect(ws.readyState).toBe(3);
    vi.advanceTimersByTime(500);
    expect(FakeWs.all).toHaveLength(2);
  });

  it("drops a dead connection at once instead of waiting for its close handshake", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const dead = FakeWs.all[0];
    let closeCalled = false;
    dead.close = () => { closeCalled = true; }; // a dead peer never answers the close frame
    dead.open();
    vi.advanceTimersByTime(1000); // ping #1
    vi.advanceTimersByTime(1000); // no pong
    expect(closeCalled).toBe(true);
    expect(ev.onConnState).toHaveBeenLastCalledWith("reconnecting");
    vi.advanceTimersByTime(400);
    expect(FakeWs.all).toHaveLength(2);
    FakeWs.all[1].open();
    expect(ev.onConnState).toHaveBeenLastCalledWith("open");
    dead.readyState = 3;
    dead.onclose?.({}); // the late close of the abandoned socket
    expect(ev.onConnState).toHaveBeenLastCalledWith("open");
    vi.advanceTimersByTime(900); // past any backoff, before the new socket's first ping
    expect(FakeWs.all).toHaveLength(2);
  });

  it("a join rejected as invalid is final: no reconnect, error surfaced", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    // The first refusal is taken as a server without motion version 3 (see below); the second is final.
    ws.recv({ type: "error", code: "bad_message", message: "invalid message" });
    ws.recv({ type: "error", code: "bad_message", message: "invalid message" });
    expect(ev.onError).toHaveBeenCalledWith("bad_message", "invalid message");
    expect(ev.onConnState).toHaveBeenLastCalledWith("idle");
    vi.advanceTimersByTime(60000);
    expect(FakeWs.all).toHaveLength(1);
  });

  it("a bad message after joining keeps the connection", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "joined", room: "r", you: "me", members: [] });
    ws.recv({ type: "error", code: "bad_message", message: "invalid message" });
    expect(ev.onError).toHaveBeenCalledWith("bad_message", "invalid message");
    expect(ev.onConnState).toHaveBeenLastCalledWith("open");
    expect(ws.readyState).toBe(1);
  });

  it("keeps the connection when pongs arrive", () => {
    const { c } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(1000);
      ws.recv({ type: "pong" });
    }
    expect(ws.readyState).toBe(1);
  });

  it("reports the host and public flag from joined and room_info, and null from older servers", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "joined", room: "r", you: "me", members: [] });
    expect(ev.onRoomInfo).toHaveBeenLastCalledWith(null);
    ws.recv({ type: "joined", room: "r", you: "me", members: [], info: { host: "me", public: false } });
    expect(ev.onRoomInfo).toHaveBeenLastCalledWith({ host: "me", public: false });
    ws.recv({ type: "room_info", host: "x", public: true });
    expect(ev.onRoomInfo).toHaveBeenLastCalledWith({ host: "x", public: true });
    c.sendSetPublic(true);
    c.sendKick("x");
    expect(ws.sent.slice(1)).toEqual([{ type: "set_public", public: true }, { type: "kick", id: "x" }]);
  });

  it.each(["kicked", "banned", "need_save"])("a room_full with reason %s is final and reported as that reason", (reason) => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "joined", room: "r", you: "me", members: [], info: { host: "x", public: false } });
    ws.recv({ type: "error", code: "room_full", message: "你已被移出这个房间", reason });
    expect(ev.onError).toHaveBeenCalledWith(reason, "你已被移出这个房间");
    expect(ev.onConnState).toHaveBeenLastCalledWith("idle");
    expect(ws.sent.at(-1)).toEqual({ type: "leave" });
    // the server closing the socket afterwards does not bring the client back
    ws.onclose?.({});
    vi.advanceTimersByTime(60000);
    expect(FakeWs.all).toHaveLength(1);
  });

  it("reports an invalid server URL without throwing", () => {
    const { c, ev } = setup();
    c.join("nonsense", INFO);
    expect(ev.onError).toHaveBeenCalledWith("bad_url", expect.any(String));
    expect(FakeWs.all).toHaveLength(0);
  });

  it("state updates are remembered for re-join", () => {
    const { c } = setup();
    c.join("http://h:1", { ...INFO });
    FakeWs.all[0].open();
    c.sendState({ character: "贝拉" });
    FakeWs.all[0].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[1].open();
    expect(FakeWs.all[1].sent[0]).toMatchObject({ type: "join", character: "贝拉" });
  });

  it("a plate put on or taken off is remembered for re-join", () => {
    const { c } = setup();
    c.join("http://h:1", { ...INFO });
    FakeWs.all[0].open();
    c.sendState({ plate: "c1" });
    expect(FakeWs.all[0].sent.at(-1)).toEqual({ type: "state", plate: "c1" });
    FakeWs.all[0].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[1].open();
    expect(FakeWs.all[1].sent[0]).toMatchObject({ type: "join", plate: "c1" });
    c.sendState({ plate: "" });
    FakeWs.all[1].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[2].open();
    expect(FakeWs.all[2].sent[0]).not.toHaveProperty("plate");
  });

  it("a status set or cleared is remembered for re-join", () => {
    const { c } = setup();
    c.join("http://h:1", { ...INFO, status: "game" });
    FakeWs.all[0].open();
    expect(FakeWs.all[0].sent[0]).toMatchObject({ type: "join", status: "game" });
    c.sendState({ nick: "n", status: "music" });
    expect(FakeWs.all[0].sent.at(-1)).toEqual({ type: "state", nick: "n", status: "music" });
    FakeWs.all[0].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[1].open();
    expect(FakeWs.all[1].sent[0]).toMatchObject({ type: "join", status: "music" });
    c.sendState({ nick: "n", status: "" });
    FakeWs.all[1].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[2].open();
    expect(FakeWs.all[2].sent[0]).not.toHaveProperty("status");
  });

  it("hands duel messages over and sends the duel messages", () => {
    const { c, ev } = setup();
    c.join("http://h:1", INFO);
    const ws = FakeWs.all[0];
    ws.open();
    ws.recv({ type: "joined", room: "r", you: "me", members: [] });
    const invite = { type: "duel_invite", duel: "d1", from: "x", to: "me", bet: 150, prize: 250, sec: 15 };
    const result = { type: "duel_result", duel: "d1", winner: "me", loser: "x", prize: 250, hands: { me: "rock", x: null } };
    for (const m of [invite, { type: "duel_start", duel: "d1", round: 1, sec: 10 },
      { type: "duel_round", duel: "d1", round: 2, sec: 10, hands: { me: "rock", x: "rock" } }, result,
      { type: "duel_over", duel: "d2", reason: "declined" }]) ws.recv(m);
    expect(ev.onDuel.mock.calls.map(([m]) => m.type)).toEqual(["duel_invite", "duel_start", "duel_round", "duel_result", "duel_over"]);
    expect(ev.onDuel).toHaveBeenCalledWith(invite);
    const sent = ws.sent.length;
    c.sendDuelInvite("x", 1500);
    c.sendDuelAnswer("d1", true);
    c.sendDuelThrow("d1", "paper");
    expect(ws.sent.slice(sent)).toEqual([
      { type: "duel_invite", id: "x", bet: 1500 }, { type: "duel_answer", duel: "d1", accept: true },
      { type: "duel_throw", duel: "d1", hand: "paper" },
    ]);
    expect(ev.onError).not.toHaveBeenCalled();
  });

  it("keeps do-not-disturb for every rejoin and sends it only when told to", () => {
    const { c } = setup();
    c.join("http://h:1", { ...INFO });
    FakeWs.all[0].open();
    expect(FakeWs.all[0].sent[0]).not.toHaveProperty("dnd");
    c.setDnd(true, false);
    expect(FakeWs.all[0].sent).toHaveLength(1);
    FakeWs.all[0].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[1].open();
    expect(FakeWs.all[1].sent[0]).toMatchObject({ type: "join", dnd: true });
    c.setDnd(false, true);
    expect(FakeWs.all[1].sent.at(-1)).toEqual({ type: "dnd", dnd: false });
    FakeWs.all[1].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[2].open();
    expect(FakeWs.all[2].sent[0]).not.toHaveProperty("dnd");
  });

  it("asks for an open room only until it is in: a reconnect after that may make the room again", () => {
    const { c, ev } = setup();
    c.join("http://h:1", { ...INFO, onlyOpen: true });
    FakeWs.all[0].open();
    expect(FakeWs.all[0].sent[0]).toMatchObject({ type: "join", onlyOpen: true });
    // Dropped before the room answered: still the same attempt.
    FakeWs.all[0].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[1].open();
    expect(FakeWs.all[1].sent[0]).toMatchObject({ type: "join", onlyOpen: true });
    FakeWs.all[1].recv({ type: "joined", room: "r", you: "me", members: [] });
    // A server restart empties its rooms; the members coming back make the room again.
    FakeWs.all[1].close();
    vi.advanceTimersByTime(400);
    FakeWs.all[2].open();
    expect(FakeWs.all[2].sent[0]).toMatchObject({ type: "join", room: "r" });
    expect(FakeWs.all[2].sent[0]).not.toHaveProperty("onlyOpen");
    // The room gone by the time the join came: final, nothing to reconnect to.
    c.join("http://h:1", { ...INFO, onlyOpen: true });
    FakeWs.all[3].open();
    FakeWs.all[3].recv({ type: "error", code: "room_full", reason: "room_closed", message: "房间里已经没有人了" });
    expect(ev.onError).toHaveBeenLastCalledWith("room_closed", "房间里已经没有人了");
    vi.advanceTimersByTime(5000);
    expect(FakeWs.all).toHaveLength(4);
  });

  it("suppresses redundant connState transitions such as leave() while already idle", () => {
    const { c, ev } = setup();
    c.leave();
    expect(ev.onConnState).not.toHaveBeenCalled();

    c.join("http://h:1", INFO);
    expect(ev.onConnState).toHaveBeenCalledTimes(1);
    expect(ev.onConnState).toHaveBeenLastCalledWith("connecting");

    c.leave();
    expect(ev.onConnState).toHaveBeenCalledTimes(2);
    expect(ev.onConnState).toHaveBeenLastCalledWith("idle");

    c.leave();
    expect(ev.onConnState).toHaveBeenCalledTimes(2);

    c.join("http://h:1", INFO);
    FakeWs.all[1].open();
    expect(ev.onConnState).toHaveBeenLastCalledWith("open");

    c.join("nonsense", INFO);
    expect(ev.onError).toHaveBeenCalledWith("bad_url", expect.any(String));
    expect(ev.onConnState).toHaveBeenLastCalledWith("idle");
  });
});
