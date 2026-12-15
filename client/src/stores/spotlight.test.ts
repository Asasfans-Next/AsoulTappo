import { describe, expect, it } from "vitest";
import { nextTick } from "vue";
import { exampleEconomy } from "../test/economy";
import { economy, type Banner } from "./economy";
import { signalUp, spotlight, spotlightAhead, spotlightOf, spotlightShown, spotlightWaits } from "./spotlight";

describe("launch spotlight", () => {
  it("is the skins sharing the newest release, titled with their series", () => {
    expect(spotlight).toEqual({
      id: "skins:2.0.0",
      title: "好戏开场",
      skins: ["嘉然好戏开场", "乃琳好戏开场", "贝拉好戏开场"],
      invite: true,
    });
  });

  it("is titled 新皮肤 when the series of the batch differ", () => {
    const skins = [
      { name: "心宜2025生日", since: "1.2.2" },
      { name: "嘉然然龙", since: "1.2.5" },
      { name: "乃琳法师", since: "1.2.5" },
      { name: "贝拉炎头队长", since: "1.2.5" },
    ];
    expect(spotlightOf(skins)).toEqual({ id: "skins:1.2.5", title: "新皮肤", skins: ["嘉然然龙", "乃琳法师", "贝拉炎头队长"] });
  });

  it("follows the newest since and ignores skins without one", () => {
    const skins = [
      { name: "嘉然山海经" },
      { name: "嘉然冬日奇迹", since: "1.2.0" },
      { name: "贝拉春日", since: "1.10.0" },
      { name: "乃琳春日", since: "v1.10.0" },
    ];
    expect(spotlightOf(skins)).toEqual({ id: "skins:1.10.0", title: "春日", skins: ["贝拉春日", "乃琳春日"] });
    expect(spotlightOf([{ name: "嘉然山海经" }])).toBeNull();
  });

  it("takes the panel over only for an Aulos batch; the 好戏开场 batch is an ordinary dialog", () => {
    expect(spotlightOf([{ name: "嘉然Aulos", series: "Aulos", since: "1.3.1" }])?.signal).toBe(true);
    expect(spotlightOf([{ name: "嘉然然龙", since: "1.2.5" }])?.signal).toBeUndefined();
    expect(spotlight?.signal).toBeUndefined();
    // The ordinary dialog goes before the update reward and needs no takeover to come up (SignalSpotlight.vue).
    expect(spotlightAhead.value).toBe(true);
    expect(spotlightShown.value).toBe(true);
    signalUp.value = true;
    expect(spotlightShown.value).toBe(true);
    signalUp.value = false;
  });

  it("waits for the limited pool keeping its skins to start, then comes up before the update reward", async () => {
    const at = Math.floor(Date.now() / 1000);
    const items = spotlight!.skins.map((name) => `char:${name}`);
    const pool = (start: number): Banner => ({ id: "circus", name: "好戏开场", start, end: start + 86400 * 21, items, rates: { skin: 0.3 }, share: 50 });
    const told = (banners: Banner[]) => {
      economy.value = { ...exampleEconomy, resonance: { ...exampleEconomy.resonance, held: items, banners } };
    };
    try {
      // Told of an hour ahead (server/app/banners.py ANNOUNCE_SECONDS), or kept for a pool it has not been told of yet.
      for (const banners of [[pool(at + 1800)], []]) {
        told(banners);
        await nextTick();
        expect(spotlightWaits.value).toBe(true);
        expect(spotlightShown.value).toBe(false);
        expect(spotlightAhead.value).toBe(false);
      }
      told([pool(at - 60)]);
      await nextTick();
      expect(spotlightWaits.value).toBe(false);
      expect(spotlightShown.value).toBe(true);
      expect(spotlightAhead.value).toBe(true);
    } finally {
      economy.value = null;
    }
  });
});
