import { expect, it } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { getCharacter, headAnchor, PET_BASE } from "../characters";
import { manifest } from "../manifest";
import SkinPortrait from "./SkinPortrait.vue";

const render = (name: string, desk = false, second = false) =>
  renderToString(createSSRApp({ render: () => h(SkinPortrait, { name, desk, detail: desk, second }) }));

it("fits the headwear and both resting paws of every skin in the card portrait", async () => {
  for (const { name } of manifest.skins) {
    const art = getCharacter(name)!;
    const html = await render(name);
    const [x, y, w, h] = html.match(/viewBox="([^"]+)"/i)![1]!.split(" ").map(Number) as [number, number, number, number];
    expect(y).toBeLessThan(headAnchor(name).y);
    expect(html).toContain(art.bgSmall);
    for (const part of ["keyboard", "mouse"] as const) {
      const hand = PET_BASE[part];
      expect(html).toContain(art[part]);
      expect(x).toBeLessThanOrEqual(hand.x);
      expect(x + w).toBeGreaterThanOrEqual(hand.x + hand.size);
      expect(y + h).toBeGreaterThanOrEqual(hand.y + hand.size);
    }
  }
});

it("keeps both hands on the full desk when a skin changes form", async () => {
  const name = "嘉然然龙";
  const art = getCharacter(name)!;
  const html = await render(name, true, true);
  expect(html).toContain(art.form!.bg);
  expect(html).toContain(art.keyboard);
  expect(html).toContain(art.mouse);
  expect(html).not.toContain("clip-path");
});
