import * as Vue from "vue";
import { afterEach, expect, it, vi } from "vitest";
import { panelView } from "../test/panelView";
import type { Drop } from "../net/api";
import { ui } from "../stores/ui";
import ResonancePage from "./ResonancePage.vue";
import RevealScene from "./RevealScene.vue";
import RevealBands from "./RevealBands.vue";

const { createRenderer, h, nextTick } = Vue;
const resonate = vi.hoisted(() => vi.fn<() => Promise<Drop[] | null>>());
vi.mock("../stores/player", async (original) => ({
  ...await original<typeof import("../stores/player")>(),
  draws: (await import("vue")).ref(10), online: (await import("vue")).ref(true), resonate,
  loadEconomy: vi.fn(),
}));
vi.mock("../audio/sfx", () => ({ prime() {}, stopTheme() {}, pageTurn() {} }));

const host = () => ({ style: {}, animate: () => ({ finished: Promise.resolve(), cancel() {} }) });
const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
  createElement: host, createText: host, createComment: host, setText() {}, setElementText() {},
  insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null, patchProp() {},
});

interface DrawPage {
  draw(count: number): void;
  revealing: boolean;
  pending: number;
  nextBatch(): Promise<Drop[] | null>;
  onRevealClose(): void;
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); resonate.mockReset(); });

it("keeps an outstanding ten-draw locked across minimize, close and reopen", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("HTMLElement", class {});
  Object.assign(ui, { panelOpen: true, panelMinimized: false, pool: "", page: "resonance" });
  let finish!: (drops: Drop[] | null) => void;
  const outstanding = new Promise<Drop[] | null>((done) => { finish = done; });
  resonate.mockReturnValue(outstanding);
  let page!: DrawPage;
  const scene: Vue.Component = { ...RevealScene, render: () => null };
  const resonance = {
    ...ResonancePage,
    render() {
      return page.revealing
        ? h(scene, { load: page.nextBatch, remaining: page.pending, onClose: page.onRevealClose })
        : null;
    },
  };
  const app = renderer.createApp(panelView(resonance));
  app.mixin({ created() {
    if (this.$.type === resonance) page = (this.$ as unknown as { setupState: DrawPage }).setupState;
  } });
  app.provide(Vue.ssrContextKey, { modules: new Set() });
  app.mount(host());
  try {
    page.draw(10);
    await vi.advanceTimersByTimeAsync(0);
    expect(resonate).toHaveBeenCalledTimes(1);
    expect(resonate).toHaveBeenCalledWith(10, undefined);
    ui.panelMinimized = true;
    await nextTick();
    ui.panelMinimized = false;
    await nextTick();
    expect(page.revealing).toBe(true);

    ui.panelOpen = false;
    await nextTick();
    ui.panelOpen = true;
    await nextTick();
    expect(resonate).toHaveBeenCalledTimes(1); // Reopening alone sends nothing.
    page.draw(10); // The user presses the key again while the first response is outstanding.
    await vi.advanceTimersByTimeAsync(0);
    expect(resonate).toHaveBeenCalledTimes(1);
  } finally {
    app.unmount();
    finish?.(null);
    await vi.advanceTimersByTimeAsync(250);
  }
});

it("finishes the reveal bands safely when their page goes away during the exit sweep", async () => {
  const app = renderer.createApp({
    ...RevealBands,
    render: () => h("div", { ref: "root" }, ["under", "mid", "over"].map((ref) => h("div", { ref }))),
  }, { count: 1 });
  app.provide(Vue.ssrContextKey, { modules: new Set() });
  const bands = app.mount(host()) as unknown as { leave(): Promise<void> };
  const leaving = bands.leave();
  app.unmount();
  await expect(leaving).resolves.toBeUndefined();
});
