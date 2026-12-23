import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSSRApp, h, type Component } from "vue";
import { renderToString } from "vue/server-renderer";
import { manifest } from "../manifest";
import { exampleEconomy } from "../test/economy";

const NOW = Date.UTC(2026, 11, 23);
const WARDROBE = manifest.cards.find((c) => c.rarity === "limited")!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(async () => {
  await vi.advanceTimersByTimeAsync(1000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** The standing pool gives the limited tier no odds; a limited pool that rates it runs or not. */
async function details(running: boolean): Promise<string[]> {
  const { setEconomy } = await import("../stores/economy");
  const { resonance } = exampleEconomy;
  const pool = { id: "forms", name: "形态共鸣", start: NOW / 1000 - 60, end: NOW / 1000 + 60, items: [], rates: { limited: 6 }, share: 50 };
  setEconomy({ ...exampleEconomy, resonance: { ...resonance, rates: { ...resonance.rates, limited: 0 }, banners: running ? [pool] : [] } });
  const { default: CardDetail } = await import("./CardDetail.vue");
  const { default: PlateDetail } = await import("./PlateDetail.vue");
  const { getPlate } = await import("../pet/plates");
  const render = async (view: Component, props: Record<string, unknown>) => {
    const ctx: { teleports?: Record<string, string> } = {};
    const html = await renderToString(createSSRApp({ render: () => h(view, props) }), ctx);
    return html + (ctx.teleports?.[".panel-overlay"] ?? "");
  };
  return [
    await render(CardDetail, { card: WARDROBE }),
    await render(PlateDetail, { plate: getPlate(WARDROBE.series!)! }),
  ];
}

it("sends a missing wardrobe card and its plate to the resonance page only while a pool gives them", async () => {
  for (const html of await details(true)) {
    expect(html).toContain("去共鸣获取");
    expect(html).not.toContain("卡池已结束");
  }
});

it("says the pool is over once nothing gives them", async () => {
  for (const html of await details(false)) {
    expect(html).toContain("卡池已结束");
    expect(html).not.toContain("去共鸣获取");
  }
});
