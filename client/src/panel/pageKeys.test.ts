// Keys on the panel's pages, which stay alive while another page is up (MainPanel.vue): what one page waits for ends
// with it, and an Escape one of them takes does not close the panel as well.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRenderer, h, KeepAlive, nextTick, ref, ssrContextKey, type App, type Component } from "vue";
import { settings } from "../stores/settings";
import { ui } from "../stores/ui";

const setHotkey = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../composables/tauri", async (original) => ({ ...await original<object>(), setHotkey }));

type Node = Record<string, unknown>;
const host = (): Node => ({ style: {}, closest: () => null, querySelector: () => null, querySelectorAll: () => [] });
const renderer = createRenderer<Node, Node>({
  createElement: host, createText: host, createComment: host, setText() {}, setElementText() {},
  insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null, patchProp() {},
});

let events: EventTarget;
let app: App | undefined;
beforeEach(() => {
  events = new EventTarget();
  vi.stubGlobal("window", {
    setTimeout, clearTimeout, setInterval, clearInterval,
    addEventListener: events.addEventListener.bind(events),
    // Node 22 does not read a boolean third argument here, so a capturing listener would stay.
    removeEventListener: (type: string, fn: EventListener, capture = false) => events.removeEventListener(type, fn, { capture }),
  });
  vi.stubGlobal("document", { querySelector: () => null, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  settings.bossKey = "";
  ui.panelOpen = true;
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  setHotkey.mockClear();
  ui.panelOpen = false;
  vi.unstubAllGlobals();
});

/** The page's own setup and hooks in a KeepAlive beside another page; `on` false turns to that one. */
function show(page: Component) {
  const on = ref(true);
  const held: { state?: Record<string, unknown> } = {};
  const Page = {
    ...(page as object),
    render(this: { $: { setupState: Record<string, unknown> } }) { held.state = this.$.setupState; return h("section"); },
  };
  const Other = { render: () => h("p") };
  app = renderer.createApp({ render: () => h(KeepAlive, null, { default: () => h(on.value ? Page : Other) }) });
  app.provide(ssrContextKey, { modules: new Set() });
  app.config.warnHandler = () => {};
  app.mount(host());
  return { on, state: () => held.state! };
}
const press = (init: object) => {
  const e = Object.assign(new Event("keydown", { cancelable: true }), { key: "", code: "", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }, init);
  events.dispatchEvent(e);
  return e;
};

it("stops recording a hotkey when the settings page is turned away from", async () => {
  const { default: SettingsPage } = await import("./SettingsPage.vue");
  const page = show(SettingsPage);
  await nextTick();
  page.state().recording = "hide";
  await nextTick();
  expect(press({ key: "a", code: "KeyA" }).defaultPrevented).toBe(true);

  page.on.value = false;
  await nextTick();
  expect(press({ key: "a", code: "KeyA" }).defaultPrevented).toBe(false);
  expect(press({ key: "v", code: "KeyV", ctrlKey: true }).defaultPrevented).toBe(false);
  await nextTick();
  expect(setHotkey).not.toHaveBeenCalled();
  expect(settings.bossKey).toBe("");

  page.on.value = true;
  await nextTick();
  expect(page.state().recording).toBe(null);
}, 20_000);

it("folds the own status on Escape without closing the panel, and leaves Escape alone once folded or away", async () => {
  const { default: OnlinePage } = await import("./OnlinePage.vue");
  const closePanel = vi.fn();
  events.addEventListener("keydown", closePanel);
  const page = show(OnlinePage);
  await nextTick();
  page.state().statusOpen = true;
  await nextTick();
  press({ key: "Escape" });
  expect(page.state().statusOpen).toBe(false);
  await nextTick();

  page.state().statusOpen = true;
  await nextTick();
  page.on.value = false;
  await nextTick();
  closePanel.mockClear();
  press({ key: "Escape" });
  expect(closePanel).toHaveBeenCalledTimes(1);
}, 20_000);
