import { createRenderer, createSSRApp, h, nextTick, ssrContextKey } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dockY, DOCK_SNAP, viewport, type Pos } from "../stores/desk";
import { DEFAULT_SETTINGS, settings } from "../stores/settings";

type DeskSetup = {
  docked: boolean;
  barPinned: boolean;
  barShown: boolean;
  plateShown: boolean;
  peek: boolean;
  gripOpen: boolean;
  ownPos: Pos;
  onOwnTap(): void;
  placeOwnDrag(p: Pos): Pos;
  onOwnMoved(p: Pos): void;
  onGrip(): void;
  swapPlate(): void;
};

function createNoopRenderer() {
  return createRenderer<Record<string, unknown>, Record<string, unknown>>({
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: () => {},
    setElementText: () => {},
    insert: () => {},
    remove: () => {},
    parentNode: () => null,
    nextSibling: () => null,
    patchProp: () => {},
  });
}

describe("own name plate auto-fold when docked on the bottom edge", () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("location", { search: "" });
    vi.stubGlobal("window", {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    });
    vi.stubGlobal("document", {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      addEventListener() {},
      removeEventListener() {},
      querySelectorAll: () => [],
    });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
    Object.assign(settings, {
      ...DEFAULT_SETTINGS,
      favorites: [...DEFAULT_SETTINGS.favorites],
      showcase: [...DEFAULT_SETTINGS.showcase],
      guide: { ...DEFAULT_SETTINGS.guide, done: [...DEFAULT_SETTINGS.guide.done] },
    });
    viewport.value = { w: 1280, h: 720 };
  });

  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.assign(settings, { ...DEFAULT_SETTINGS, favorites: [...DEFAULT_SETTINGS.favorites], showcase: [...DEFAULT_SETTINGS.showcase] });
  });

  async function renderDeskHtml(beforeRender?: (state: DeskSetup) => void): Promise<string> {
    const { default: App } = await import("../App.vue");
    const app = createSSRApp({ render: () => h(App) });
    app.mixin({
      created() {
        const inst = this.$ as unknown as { type?: { __name?: string }; setupState?: DeskSetup };
        if (inst?.type?.__name === "App" && inst.setupState) beforeRender?.(inst.setupState);
      },
    });
    return renderToString(app);
  }

  async function mountDeskState(): Promise<DeskSetup> {
    const { default: App } = await import("../App.vue");
    const HostApp = { ...App, render: () => null };
    let state: DeskSetup | undefined;
    const app = createNoopRenderer().createApp({ render: () => h(HostApp) });
    app.provide(ssrContextKey, { modules: new Set() });
    app.mixin({
      created() {
        const inst = this.$ as unknown as { type?: { __name?: string }; setupState?: DeskSetup };
        if (inst?.type?.__name === "App" && inst.setupState) state = inst.setupState;
      },
    });
    app.mount({});
    cleanups.push(() => app.unmount());
    await nextTick();
    await Promise.resolve();
    return state!;
  }

  it("tucks the own name plate away when docked and only reveals it while peeking", async () => {
    settings.barPlate = true;
    settings.petDocked = true;
    settings.plate = "achao";
    settings.nick = "测试贝极星";

    const idleHtml = await renderDeskHtml();
    expect(idleHtml).not.toContain("own-plate");
    expect(idleHtml).not.toContain("desk-plate");
    expect(idleHtml).not.toContain("bar-box");

    // Tapping the docked pet lifts it and peeks the own name plate with its menu handle (no fold item).
    const peekHtml = await renderDeskHtml((s) => {
      s.onOwnTap();
      s.onGrip();
    });
    expect(peekHtml).toContain("own-plate");
    expect(peekHtml).toContain('title="更多"');
    expect(peekHtml).toContain("换回任务栏");
    expect(peekHtml).not.toContain("收起任务栏");
    expect(peekHtml).not.toContain("desk-plate");

    // Live reactivity: tapping peeks, handle holds GripMenu open without pinning, and PEEK_MS tucks it away.
    const state = await mountDeskState();
    expect(state.ownPos.y).toBe(dockY(1, { w: 1280, h: 720 }));

    state.onOwnTap();
    await nextTick();
    expect(state.peek).toBe(true);
    expect(state.barShown).toBe(true);
    expect(state.plateShown).toBe(true);
    expect(state.ownPos.y).toBeLessThan(dockY(1, { w: 1280, h: 720 }));

    state.onGrip();
    await nextTick();
    expect(state.gripOpen).toBe(true);
    expect(settings.barFolded).toBe(false);

    vi.advanceTimersByTime(6000);
    await nextTick();
    expect(state.peek).toBe(true);

    state.onGrip();
    await nextTick();
    expect(state.gripOpen).toBe(false);
    vi.advanceTimersByTime(6000);
    await nextTick();
    expect(state.peek).toBe(false);
    expect(state.barShown).toBe(false);
    expect(state.ownPos.y).toBe(dockY(1, { w: 1280, h: 720 }));
  });

  it("auto-hides a visible own name plate as soon as a drag snaps onto the bottom edge", async () => {
    settings.barPlate = true;
    settings.barFolded = false;
    settings.petDocked = false;
    settings.petX = 800;
    settings.petY = 300;

    expect(await renderDeskHtml()).toContain("own-plate");

    const edge = dockY(1, { w: 1280, h: 720 });
    const snappedHtml = await renderDeskHtml((s) => {
      s.placeOwnDrag({ x: 800, y: edge - DOCK_SNAP + 2 });
    });
    expect(snappedHtml).not.toContain("own-plate");
    expect(snappedHtml).not.toContain("desk-plate");

    const state = await mountDeskState();
    expect(state.barShown).toBe(true);
    const snapped = state.placeOwnDrag({ x: 800, y: edge - DOCK_SNAP + 2 });
    await nextTick();
    expect(snapped.y).toBe(edge);
    expect(state.docked).toBe(true);
    expect(state.barShown).toBe(false);

    state.onOwnMoved(snapped);
    await nextTick();
    expect(settings.petDocked).toBe(true);
    expect(state.barShown).toBe(false);
  });

  it("swapping from the strip to the name plate on a docked pet peeks the plate and then auto-folds", async () => {
    settings.barPlate = false;
    settings.petDocked = true;

    const state = await mountDeskState();
    state.onOwnTap();
    await nextTick();
    expect(state.peek).toBe(true);
    expect(state.plateShown).toBe(false);

    state.onGrip();
    await nextTick();
    expect(state.gripOpen).toBe(true);

    state.swapPlate();
    await nextTick();
    expect(settings.barPlate).toBe(true);
    expect(state.plateShown).toBe(true);
    expect(state.peek).toBe(true);

    vi.advanceTimersByTime(6000);
    await nextTick();
    expect(state.peek).toBe(false);
    expect(state.barShown).toBe(false);
  });
});
