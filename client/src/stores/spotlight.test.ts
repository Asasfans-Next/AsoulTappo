import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { exampleEconomy } from "../test/economy";
import { poolNow } from "../resonance";
import { APP_VERSION } from "../version";
import { agree } from "../legal/consent";
import { settings } from "./settings";
import { economy, economyVersion, setEconomy, type Banner } from "./economy";
import { signalUp, spotlight, spotlightAhead, spotlightKnown, spotlightOf, spotlightShown, spotlightWaits } from "./spotlight";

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
    setEconomy(exampleEconomy);
    try {
      // The ordinary dialog goes before the update reward and needs no takeover to come up (SignalSpotlight.vue).
      expect(spotlightAhead.value).toBe(true);
      expect(spotlightShown.value).toBe(true);
      signalUp.value = true;
      expect(spotlightShown.value).toBe(true);
      signalUp.value = false;
    } finally {
      economy.value = null;
      economyVersion.value = undefined;
    }
  });

  it("waits for the economy this version asks for, holding the update reward back meanwhile", () => {
    const items = spotlight!.skins.map((name) => `char:${name}`);
    try {
      // What an older version was told: the pool keeping the skins is not in it.
      setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, held: [] } }, undefined, undefined, "1.3.1");
      expect(spotlightKnown.value).toBe(false);
      expect(spotlightShown.value).toBe(false);
      expect(spotlightAhead.value).toBe(true);
      const at = Math.floor(Date.now() / 1000);
      setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, held: items,
        banners: [{ id: "circus", name: "好戏开场", start: at - 60, end: at + 86400, items, rates: { skin: 0.3 }, share: 50 }] } });
      expect(economyVersion.value).toBe(APP_VERSION);
      expect(spotlightShown.value).toBe(true);
    } finally {
      economy.value = null;
      economyVersion.value = undefined;
    }
  });

  it("waits for the limited pool keeping its skins to start, then comes up before the update reward", async () => {
    const at = Math.floor(Date.now() / 1000);
    const items = spotlight!.skins.map((name) => `char:${name}`);
    const pool = (start: number, id = "circus", rated = items): Banner =>
      ({ id, name: id, start, end: start + 86400 * 21, items: rated, rates: { skin: 0.3 }, share: 50 });
    const told = (banners: Banner[]) => {
      setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, held: items, banners } });
    };
    try {
      // Told of an hour ahead (server/app/banners.py ANNOUNCE_SECONDS), or kept for a pool it has not been told of yet;
      // another pool running that gives skins but not these is not theirs either.
      for (const banners of [[pool(at + 1800)], [], [pool(at - 60, "other", ["char:嘉然Aulos"])]]) {
        told(banners);
        await nextTick();
        expect(spotlightWaits.value).toBe(true);
        expect(spotlightShown.value).toBe(false);
        expect(spotlightAhead.value).toBe(false);
      }
      told([pool(at + 1800)]);
      // It goes by the pools' clock, the one the resonance page reads.
      poolNow.value = (at + 1801) * 1000;
      await nextTick();
      expect(spotlightWaits.value).toBe(false);
      expect(spotlightShown.value).toBe(true);
      expect(spotlightAhead.value).toBe(true);
    } finally {
      poolNow.value = Date.now();
      economy.value = null;
      economyVersion.value = undefined;
    }
  });

  it("reads the pools' clock afresh when it starts waiting: the pool may have opened while it stood still", async () => {
    const at = Math.floor(Date.now() / 1000);
    const items = spotlight!.skins.map((name) => `char:${name}`);
    try {
      poolNow.value = (at - 600) * 1000;
      setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, held: items,
        banners: [{ id: "circus", name: "好戏开场", start: at - 60, end: at + 86400, items, rates: { skin: 0.3 }, share: 50 }] } });
      await nextTick();
      expect(spotlightWaits.value).toBe(false);
      expect(spotlightShown.value).toBe(true);
    } finally {
      poolNow.value = Date.now();
      economy.value = null;
      economyVersion.value = undefined;
    }
  });

  // Last: once over, the wait for this version's economy stays over.
  it("goes by what it has a while after the terms are agreed to, when this version's economy does not come", async () => {
    vi.useFakeTimers();
    const { termsAgreed, statementSeen } = settings;
    try {
      setEconomy(exampleEconomy, undefined, undefined, "1.3.1");
      await vi.advanceTimersByTimeAsync(60_000);
      // Nothing is asked for before the terms and the statement are agreed to: no time is up yet.
      expect(spotlightKnown.value).toBe(false);
      agree();
      await vi.advanceTimersByTimeAsync(19_000);
      expect(spotlightKnown.value).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(spotlightKnown.value).toBe(true);
      expect(spotlightShown.value).toBe(true);
    } finally {
      Object.assign(settings, { termsAgreed, statementSeen });
      vi.useRealTimers();
      economy.value = null;
      economyVersion.value = undefined;
    }
  });
});
