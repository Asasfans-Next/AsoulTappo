// The panel's close keeps its pages only while something under way holds them (PanelApp.vue, ui.panelHeld).
import { afterEach, expect, it } from "vitest";
import { createRenderer, h, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ssrContextKey } from "vue";
import { panelView } from "../test/panelView";
import { holdPanel, ui } from "../stores/ui";

const host = () => ({});
const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
  createElement: host, createText: host, createComment: host, setText() {}, setElementText() {},
  insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null, patchProp() {},
});

function mount() {
  const log: string[] = [];
  const page = {
    setup() {
      onMounted(() => log.push("mounted"));
      onActivated(() => log.push("activated"));
      onDeactivated(() => log.push("deactivated"));
      onUnmounted(() => log.push("unmounted"));
      return () => h("div");
    },
  };
  const app = renderer.createApp(panelView(page));
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount(host());
  return { app, log };
}

afterEach(() => {
  ui.panelHeld.clear();
  Object.assign(ui, { panelOpen: false, panelMinimized: false });
});

it("lets the pages go when closed with nothing held", async () => {
  Object.assign(ui, { panelOpen: true, panelMinimized: false });
  const { app, log } = mount();
  await nextTick();
  ui.panelOpen = false;
  await nextTick();
  expect(log.at(-1)).toBe("unmounted");
  ui.panelOpen = true;
  await nextTick();
  expect(log.filter((e) => e === "mounted")).toHaveLength(2);
  app.unmount();
});

it("keeps them while held, and lets them go once the hold ends with the panel still closed", async () => {
  Object.assign(ui, { panelOpen: true, panelMinimized: false });
  const { app, log } = mount();
  await nextTick();
  holdPanel("draw", true);
  ui.panelOpen = false;
  await nextTick();
  expect(log.at(-1)).toBe("deactivated");
  ui.panelOpen = true;
  await nextTick();
  expect(log.filter((e) => e === "mounted")).toHaveLength(1);
  expect(log.at(-1)).toBe("activated");

  ui.panelOpen = false;
  await nextTick();
  holdPanel("practice", true);
  holdPanel("draw", false);
  await nextTick();
  expect(log.at(-1)).toBe("deactivated");
  holdPanel("practice", false);
  await nextTick();
  expect(log.at(-1)).toBe("unmounted");
  app.unmount();
});
