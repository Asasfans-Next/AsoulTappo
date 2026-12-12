import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRenderer, h, markRaw, nextTick, ref, type Component } from "vue";
import type { CalendarEventItem } from "../../calendar/types";
import type { LiveTicket } from "../../net/api";
import type { TicketProgress } from "../../stores/tickets";
import LiveTicketCard from "./LiveTicketCard.vue";

vi.mock("../../stores/settings", () => ({ settings: { scheduleZone: "beijing" } }));
vi.mock("../../stores/theme", async () => ({ reducedMotion: (await import("vue")).ref(false) }));
vi.mock("../../stores/liveCalendar", () => ({ isEventFollowed: () => false, isEventStarred: () => false, toggleEventStar: vi.fn() }));
vi.mock("../../composables/tauri", () => ({ openLiveLink: vi.fn() }));
vi.mock("../../ui/Icon.vue", () => ({ default: () => null }));
vi.mock("../tickets/useWatchedSeconds", async () => {
  const { ref } = await import("vue");
  return { useWatchedSeconds: () => ref(0) };
});
vi.mock("../../ui/CharacterAvatar.vue", () => ({ default: () => null }));

const nowSec = Date.parse("2026-12-11T12:00:00+08:00") / 1000;
const event = {
  id: "live-1", startAt: nowSec - 1000, endAt: nowSec + 3600, title: "夜谈", label: "直播", kind: "live", allDay: false,
  status: "scheduled", links: {}, memberIds: ["diana"],
} as unknown as CalendarEventItem;
const ticket = { eventId: event.id, startAt: event.startAt, title: event.title, memberIds: event.memberIds,
  earnedAt: nowSec, watchedSeconds: 900, makeup: false } as LiveTicket;

/** A stand-in DOM node: in sight, inside a panel with an overlay, and animating on timers. */
class Node {
  style = {};
  inert = false;
  constructor() { markRaw(this); }
  closest(selector: string) { return selector === ".ui-scroll" ? null : this; }
  querySelector() { return this; }
  getBoundingClientRect() { return { width: 240, height: 120, top: 0, left: 0, bottom: 120 }; }
  cloneNode() { return new Node(); }
  removeAttribute() {}
  setAttribute() {}
  append() {}
  remove() {}
  animate(_frames: unknown, options: { duration: number }) {
    return { finished: new Promise<void>((resolve) => setTimeout(resolve, options.duration)) };
  }
}
const root = new Node();
const renderer = createRenderer<Node, Node>({
  createElement: () => new Node(), createComment: () => new Node(), createText: () => new Node(),
  insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {}, parentNode: () => root, nextSibling: () => null,
});
// The card as it is, drawn as its wrap alone.
const card = { ...LiveTicketCard, render(_ctx: unknown, _cache: unknown, _props: unknown, state: Record<string, unknown>) {
  return h("article", { ref: (node: unknown) => { state.wrapEl = node; } });
} } as Component;

describe("LiveTicketCard stub", () => {
  let unmount: (() => void) | undefined;
  beforeEach(() => {
    vi.useFakeTimers({ now: nowSec * 1000 });
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  });
  afterEach(() => {
    unmount?.();
    unmount = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("lands when the card goes while the stub is on its way", async () => {
    const shown = ref(true);
    const stub = ref<LiveTicket>();
    const progress = ref<TicketProgress | undefined>({ watched: 899, readAt: nowSec * 1000, required: 900 });
    const tear = vi.fn(), landed = vi.fn();
    const app = renderer.createApp({
      setup: () => () => (shown.value
        ? h(card, { event, nowSec, stub: stub.value, progress: progress.value, ticketKey: () => root, onTear: tear, onLanded: landed })
        : null),
    });
    // Tests compile the card for server rendering, whose setup notes its module in this context.
    app.provide(Symbol.for("v-scx"), { modules: new Set() });
    app.mount(root);
    unmount = () => app.unmount();

    stub.value = ticket;
    progress.value = undefined;
    await nextTick();
    expect(tear).toHaveBeenCalledWith(event.id);
    await vi.advanceTimersByTimeAsync(300);
    expect(landed).not.toHaveBeenCalled();

    shown.value = false;
    await nextTick();
    expect(landed).toHaveBeenCalledWith(event.id);
    await vi.advanceTimersByTimeAsync(800);
    expect(landed).toHaveBeenCalledTimes(1);
  });
});
