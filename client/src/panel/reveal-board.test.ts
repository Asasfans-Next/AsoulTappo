import { describe, expect, it } from "vitest";
import { manifest } from "../manifest";
import { entriesOf, memberTone } from "./reveal-board";
import { stagePoster, ticketPortrait } from "./stage-posters";

describe("memberTone", () => {
  it("fills a skin's reveal with its member's colour", () => {
    const tone = memberTone("乃琳");
    expect(tone["--tone-fill"]).toContain("#4F63C9");
    expect(tone["--tone-glow"]).toBe("rgba(79, 99, 201, 0.72)");
    expect(tone["--tone-ink"]).toBe("#fff");
  });
  it("writes in dark ink on the light member colours", () => {
    expect(memberTone("嘉然")["--tone-ink"]).toBe("var(--ink)");
    expect(memberTone("贝拉")["--tone-ink"]).toBe("var(--ink)");
  });
  it("leaves an unknown skin to the default tone", () => {
    expect(memberTone("nobody")).toEqual({});
  });
});

describe("entriesOf", () => {
  const card = manifest.cards.find((c) => c.holo)!;
  const drop = (over: object) => ({ item: `card:${card.id}`, rarity: "common" as const, tier: "normal" as const, new: false, count: 1, shards: 20, ...over });

  it("lifts a first holo version into the spotlight under its own label, on the holo band", () => {
    const [e] = entriesOf([drop({ holo: true, new: true, cardNew: false, shards: 0 })]);
    expect(e!.holo).toBe(true);
    expect(e!.spot).toBe(true);
    expect(e!.kind).toBe("镭射款");
    expect(e!.tone).toBe("tone-holo");
  });

  it("shows a repeat holo version marked but without the spotlight, and a plain draw as before", () => {
    const [again, plain] = entriesOf([drop({ holo: true, new: false, cardNew: false }), drop({})]);
    expect(again!.holo).toBe(true);
    expect(again!.spot).toBe(false);
    expect(plain!.holo).toBe(false);
    expect(plain!.kind).not.toBe("镭射款");
    expect(plain!.tone).toBe("tone-common");
    expect(again!.key).not.toBe(plain!.key);
  });
});

describe("好戏开场 reveal art", () => {
  it("reserves the ticket for a new circus skin, including grouped draws", () => {
    const skin = { rarity: "skin" as const, new: true, count: 1, shards: 0 };
    const [diana, bella, eileen, repeat, other] = entriesOf([
      ...["嘉然", "贝拉", "乃琳"].map((member) => ({ ...skin, item: `char:${member}好戏开场` })),
      { ...skin, item: "char:嘉然好戏开场", new: false },
      { ...skin, item: "char:嘉然Aulos" },
    ]);
    const art = [diana, bella, eileen].map((entry) => ticketPortrait(entry!)!.src);
    expect(new Set(art).size).toBe(3);
    expect(ticketPortrait(repeat!)).toBeUndefined();
    expect(ticketPortrait(other!)).toBeUndefined();
    const [group] = entriesOf(Array.from({ length: 12 }, (_, i) => ({ ...skin, item: "char:嘉然好戏开场", new: i === 0 })));
    expect(ticketPortrait(group!)?.src).toBe(art[0]);
  });

  it("prints the drawn card only for the foil version", () => {
    const card = manifest.cards.find((c) => c.holo)!;
    const plain = { item: `card:${card.id}`, rarity: "common" as const, new: true, count: 1, shards: 0 };
    const [base, foil] = entriesOf([plain, { ...plain, holo: true }]);
    expect(stagePoster(foil!)).toEqual({ scene: foil!.art, print: true });
    expect(ticketPortrait(foil!)).toBeUndefined();
    expect(stagePoster(base!)?.print).toBeUndefined();
  });

  it("keeps the three featured skins on their own illustrated stages", () => {
    const portraits = ["嘉然", "乃琳", "贝拉"].map((member) => {
      const [skin] = entriesOf([{ item: `char:${member}好戏开场`, rarity: "skin", new: true, count: 1, shards: 0 }]);
      const poster = stagePoster(skin!);
      expect(poster?.art).toBeTruthy();
      expect(poster?.print).toBeUndefined();
      return poster!.art;
    });
    expect(new Set(portraits).size).toBe(3);
  });
});
