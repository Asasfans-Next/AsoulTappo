// Run the real stage and spotlight setup/unmount hooks. Supply layout and a frame clock in place of a WebView.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRenderer, h, nextTick, ssrContextKey, type Component, type Ref } from "vue";
import { panelView } from "../test/panelView";
import BannerStage from "./BannerStage.vue";
import PoolStage from "./PoolStage.vue";
import SignalSpotlight from "./SignalSpotlight.vue";
import { ground, stageCue, ui } from "../stores/ui";
import { settings } from "../stores/settings";
import { signalUp, spotlightUnread } from "../stores/spotlight";
import { panelQueue } from "../stores/guide";

vi.mock("../stores/spotlight", async () => {
  const { ref } = await import("vue");
  const unread = ref(false);
  return {
    spotlight: { signal: true, skins: ["嘉然Aulos"] }, spotlightShown: ref(false),
    signalUp: ref(false), spotlightUnread: unread, readSpotlight: () => { unread.value = false; },
  };
});
vi.mock("../composables/tauri", async (original) => ({
  ...await original<typeof import("../composables/tauri")>(), isPanelWindow: true,
}));
vi.mock("../stores/guide", async () => ({
  panelQueue: (await import("vue")).reactive({ reveal: false, reward: false, firstMonth: false }),
  rewardKnown: (await import("vue")).ref(true),
}));
vi.mock("../resonance", async (original) => ({
  ...await original<typeof import("../resonance")>(), poolFor: () => "aulos",
}));

const mockUnread = spotlightUnread as Ref<boolean>;
const bounds = vi.fn(() => ({ left: 0, right: 900, top: 0, bottom: 600, width: 900, height: 600 }));
const floor = { getBoundingClientRect: bounds };
const host = () => ({
  closest: (selector: string) => selector === ".main" ? { querySelector: () => floor } : null,
  getBoundingClientRect: bounds, clientWidth: 900, clientHeight: 600, offsetWidth: 900,
});
const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
  createElement: host, createComment: host, createText: host, insert() {}, remove() {},
  patchProp() {}, setText() {}, setElementText() {}, parentNode: () => null, nextSibling: () => null,
});
let observed!: () => void;
const frames = new Map<number, FrameRequestCallback>();
let id = 0;
function frame() {
  const callbacks = [...frames.values()];
  frames.clear();
  for (const cb of callbacks) cb(performance.now());
}
const banner = { id: "aulos", name: "Aulos", start: 0, end: 1, items: ["char:嘉然Aulos"] };
function mountStage(type: "banner" | "pool", pool = banner) {
  const stage: Component = type === "banner"
    ? { ...BannerStage, render: () => h("section", { ref: "stageEl" }, [h("div", { ref: "handEl" })]) }
    : { ...PoolStage, render: () => h("div", { ref: "sheetEl" }, [h("b", { ref: "titleEl" })]) };
  const props = type === "banner" ? { banner: pool, busy: false } : { busy: false };
  const app = renderer.createApp(panelView({ render: () => h(stage, props) }));
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount(host());
  return app;
}

beforeEach(() => {
  vi.useFakeTimers();
  const events = new EventTarget();
  vi.stubGlobal("window", {
    setTimeout, clearTimeout, setInterval, clearInterval, addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events),
  });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("document", { createRange: () => ({ selectNodeContents() {}, getBoundingClientRect: bounds }) });
  vi.stubGlobal("getComputedStyle", () => ({ flexDirection: "row" }));
  vi.stubGlobal("ResizeObserver", class {
    constructor(cb: () => void) { observed = cb; }
    observe() {} disconnect() {}
  });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key));
  settings.stageMuted = false;
  settings.openingsSeen = [];
  Object.assign(panelQueue, { reveal: false, reward: false, firstMonth: false });
  mockUnread.value = false;
  ui.panelOpen = true;
});
afterEach(() => {
  Object.assign(ground, { film: false, whole: false, aulos: false, banner: false, quake: "", cut: "" });
  frames.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["banner", "pool"] as const)("%s measures overlapping resize notifications once in the next frame", async (type) => {
  const app = mountStage(type);
  await nextTick();
  frame();
  bounds.mockClear();
  observed();
  observed();
  expect(bounds).not.toHaveBeenCalled();
  expect(frames.size).toBe(1);
  frame();
  expect(bounds).toHaveBeenCalled();
  observed();
  app.unmount();
  expect(frames.size).toBe(0);
});

it("releases the full-panel film and sidebar when closed during the Aulos intro", async () => {
  const app = mountStage("banner");
  await nextTick();
  expect([ground.film, ground.whole]).toEqual([true, true]);
  ui.panelOpen = false;
  await nextTick();
  const stateAfterClose = [ground.film, ground.whole];
  app.unmount();
  expect(stateAfterClose).toEqual([false, false]);
});

it("stops listening for the takeover film when closed between black and lights-up", async () => {
  mockUnread.value = true;
  const app = renderer.createApp({ ...SignalSpotlight, render: () => h("div") });
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount(host());
  await vi.advanceTimersByTimeAsync(801);
  const escape = () => window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  expect(signalUp.value).toBe(true);
  escape();
  await vi.advanceTimersByTimeAsync(3000);
  escape();
  const cue = stageCue.value;
  await vi.advanceTimersByTimeAsync(721);
  expect([ground.cut, ui.page, ui.pool, stageCue.value, spotlightUnread.value])
    .toEqual(["black", "resonance", "aulos", cue + 1, false]);
  app.unmount();
  expect([ground.cut, signalUp.value]).toEqual(["", false]);
  // A later view now owns the dark overlay while waiting for its own film.
  ground.cut = "black";
  ground.film = true;
  await vi.advanceTimersByTimeAsync(500);
  expect(ground.cut).toBe("black");
});

it("plays the 好戏开场 PV again after a dialog cut it short, and not after the player did", async () => {
  const circus = (id: string) => ({ id, name: "好戏开场", start: 0, end: 1, items: ["char:嘉然好戏开场"] });
  const press = () => window.dispatchEvent(new Event("pointerdown"));
  const app = mountStage("banner", circus("circus-cut"));
  await nextTick();
  expect(ground.whole).toBe(true);
  // The update reward comes up over it: the PV goes, and comes back from its start once the reward is gone.
  panelQueue.reward = true;
  await nextTick();
  expect(ground.whole).toBe(false);
  panelQueue.reward = false;
  await nextTick();
  expect(ground.whole).toBe(true);
  // The first time a press does nothing until it has played FILM_SKIP_S in.
  press();
  await vi.advanceTimersByTimeAsync(1000);
  expect(ground.whole).toBe(true);
  app.unmount();
  // Left by the page meanwhile, it plays again on the way back.
  const back = mountStage("banner", circus("circus-cut"));
  await nextTick();
  expect(ground.whole).toBe(true);
  back.unmount();

  settings.openingsSeen = ["嘉然好戏开场"];
  const seen = mountStage("banner", circus("circus-skipped"));
  await nextTick();
  expect(ground.whole).toBe(true);
  press();
  await vi.advanceTimersByTimeAsync(2000);
  expect(ground.whole).toBe(false);
  panelQueue.reward = true;
  await nextTick();
  panelQueue.reward = false;
  await nextTick();
  expect(ground.whole).toBe(false);
  seen.unmount();
});
