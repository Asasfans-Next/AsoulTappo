import { expect, it } from "vitest";
import { createRenderer, h, KeepAlive, nextTick, ref, type ComputedRef } from "vue";
import { usePageActive } from "./usePageActive";

const host = () => ({});
const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
  createElement: host, createComment: host, createText: host, insert() {}, remove() {},
  patchProp() {}, setText() {}, setElementText() {}, parentNode: () => null, nextSibling: () => null,
});

it("is off for a component mounted under a page that is put away, until the page comes back", async () => {
  const page = ref<"one" | "two">("one");
  const more = ref(false);
  let active: ComputedRef<boolean> | undefined;
  const Probe = { setup() { active = usePageActive(); return () => null; } };
  // A page that still updates while put away, as the resonance page does on the pools' clock.
  const One = { name: "One", setup: () => () => h("div", more.value ? [h(Probe)] : []) };
  const Two = { name: "Two", render: () => h("div") };
  renderer.createApp({ render: () => h(KeepAlive, null, [page.value === "one" ? h(One) : h(Two)]) }).mount(host());
  page.value = "two";
  await nextTick();
  more.value = true;
  await nextTick();
  expect(active?.value).toBe(false);
  page.value = "one";
  await nextTick();
  expect(active?.value).toBe(true);
});
