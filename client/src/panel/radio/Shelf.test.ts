import { afterEach, expect, it, vi } from "vitest";
import { createSSRApp, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import Shelf from "./Shelf.vue";

const mounted = vi.hoisted(() => [] as (() => void)[]);
vi.mock("vue", async (original) => ({
  ...(await original<typeof import("vue")>()),
  onMounted: (hook: () => void) => { mounted.push(hook); },
  onActivated: () => {},
  onBeforeUnmount: () => {},
}));

afterEach(() => {
  mounted.length = 0;
  vi.unstubAllGlobals();
});

/** Lays `count` cards out in a row `width` wide; returns how many show, and the columns they are laid out in. */
async function layOut(props: Record<string, unknown>, count: number, width: number) {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("getComputedStyle", () => ({ paddingLeft: "4px", paddingRight: "4px" }));
  const hidden = Array.from({ length: count }, () => false);
  const children = hidden.map((_, i) => ({ toggleAttribute: (_name: string, on: boolean) => { hidden[i] = on; } }));
  let bindings!: { row: Ref<unknown>; cols: Ref<number> };
  await renderToString(createSSRApp({
    setup() {
      bindings = Shelf.setup!({ title: "", gap: 10, ...props } as never, { emit() {}, expose() {}, attrs: {}, slots: {} } as never) as never;
      return () => null;
    },
  }));
  bindings.row.value = { clientWidth: width, children };
  mounted.forEach((hook) => hook());
  return { shown: hidden.filter((h) => !h).length, cols: bindings.cols.value };
}

// The radio home page's members, in the narrowest panel (640 wide), one about 770 wide, and the usual one.
it.each([424, 526, 756])("keeps every card of a fit row on show, %i wide", async (width) => {
  expect(await layOut({ itemWidth: 96, fit: true }, 5, width)).toEqual({ shown: 5, cols: 5 });
});

it("fills any other row with whole cards and hides the rest", async () => {
  expect(await layOut({ itemWidth: 96 }, 5, 424)).toEqual({ shown: 4, cols: 4 });
  expect(await layOut({ itemWidth: 96 }, 5, 756)).toEqual({ shown: 5, cols: 7 });
});
