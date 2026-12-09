import { describe, expect, it } from "vitest";
import { manifest } from "../manifest";
import { photoItemsOf } from "../photocards";
import firstSheet from "../assets/photocards/asoul2026/cards.json";
import { OPEN_ART, PEN_PACE, penPath, seriesArt, writeMs, type CardInfo } from "./art";
import { photoInk } from "./thumbs";

const all = manifest.photocards.flatMap((s) => {
  const art = seriesArt(s.id);
  return art ? [{ series: s, art }] : [];
});
const picture = (url: unknown) => expect(url).toMatch(/\.webp|^data:image\/webp/);

describe("the art of the photocards", () => {
  it("loads every listed series and skips unknown names", () => {
    expect(all.map((a) => a.art.id)).toEqual(manifest.photocards.map((s) => s.id));
    expect(seriesArt("nope")).toBeNull();
    expect(seriesArt("asoul2026")).toBe(seriesArt("asoul2026"));
    expect(seriesArt("asoul2026")!.stage).not.toBeNull();
  });

  it("has the pictures every series shares", () => {
    for (const url of Object.values(OPEN_ART)) picture(url);
  });

  it("borrows the signatures of the first series for Dreamy Magical Night, at the same places", () => {
    const art = seriesArt("dreamy2025")!, first = seriesArt("asoul2026")!;
    expect(photoItemsOf("dreamy2025", "sign").map((i) => i.card)).toEqual(photoItemsOf("dreamy2025", "solo").map((i) => i.card));
    expect(Object.keys(art.signs).sort()).toEqual(["bella", "diana", "eileen"]);
    for (const member of Object.keys(art.signs)) {
      const { url, ...mine } = art.signs[member];
      const { url: theirs, ...same } = first.signs[member];
      picture(url);
      expect(url).not.toBe(theirs);
      expect(mine).toEqual(same);
    }
  });

  it("writes every signature at about the first series' pace, and the first series' at their own time", () => {
    for (const [member, s] of Object.entries(firstSheet.signs)) expect(seriesArt("asoul2026")!.signs[member].ms).toBe(s.ms);
    const times = all.flatMap(({ art }) => Object.values(art.signs).map((s) => s.ms));
    for (const { art } of all) {
      for (const sign of Object.values(art.signs)) {
        expect(penPath(sign.tip) / sign.ms).toBeGreaterThanOrEqual(PEN_PACE * 0.999);
        expect(sign.ms).toBeLessThan(1.25 * Math.max(...Object.values(firstSheet.signs).map((s) => s.ms)));
      }
    }
    expect(Math.min(...times)).toBeGreaterThan(1000);
    // A recording at the speed it was drawn, ten seconds and more, is sped up to the pace.
    const slow: [number, number][] = Array.from({ length: 1201 }, (_, i) => [i * 4, 0]);
    expect(writeMs(12000, slow)).toBe(Math.ceil(penPath(slow) / PEN_PACE));
    expect(penPath(slow)).toBeCloseTo(4800);
    expect(writeMs(1500, slow)).toBe(1500);
    expect(penPath([[0, 0], null, [10, 0], [200, 0], [205, 0]])).toBe(5);
  });

  it("colours only the Shining Stage box with a picture", () => {
    expect(manifest.photocards.filter((s) => seriesArt(s.id)!.boxGround).map((s) => s.id)).toEqual(["shining2025"]);
  });

  it("signs every Shining Stage solo card with its member's gold autograph", () => {
    const series = "shining2025", art = seriesArt(series)!;
    expect(photoItemsOf(series, "sign").map((i) => i.card)).toEqual(photoItemsOf(series, "solo").map((i) => i.card));
    expect(Object.keys(art.signs).sort()).toEqual(["fiona", "gladys"]);
    const inks = new Set<string>();
    for (const member of ["fiona", "gladys"]) {
      const sign = art.signs[member];
      picture(sign.url);
      expect(sign.tip).toContain(null);
      const solos = photoItemsOf(series, "solo").filter((item) => art.card(item.card)!.stand[0] === member);
      for (const solo of solos) {
        expect(photoInk(solo)).toBeNull();
        expect(art.signed(solo.card)!.signed).toBe(sign);
        const ink = photoInk({ ...solo, kind: "sign" })!;
        picture(ink.src);
        const [w, h] = art.card(solo.card)!.size;
        expect(parseFloat(ink.style.left)).toBeCloseTo(sign.box[0] / w * 100);
        expect(parseFloat(ink.style.top)).toBeCloseTo(sign.box[1] / h * 100);
        inks.add(ink.src);
      }
      expect(solos.some((item) => art.card(item.card)!.back === "black-magic")).toBe(true);
    }
    expect(inks.size).toBe(2);
  });
});

describe.each(all)("the art of $series.id", ({ series, art }) => {
  it("has a front, a mat and a back for every card, in the manifest's order", () => {
    expect(art.cards.map((c) => [c.id, c.kind])).toEqual(series.cards.map((c) => [c.id, c.kind]));
    for (const c of art.cards) {
      for (const url of [...c.front, ...c.behind]) picture(url);
      expect(new Set([...c.front, ...c.behind]).size).toBe(4);
      expect(art.card(c.id)).toBe(c);
    }
    expect(new Set(art.cards.map((c) => c.front[0])).size).toBe(art.cards.length);
  });

  it("has the signatures issued by the series", () => {
    for (const c of art.cards) {
      const signed = art.signed(c.id);
      if (series.signed === false || c.kind !== "solo") {
        expect(signed).toBeUndefined();
        continue;
      }
      const { signed: sign, ...rest } = signed!;
      picture(sign!.url);
      expect(sign!.member).toBe(c.stand[0]);
      expect(sign!.ms).toBeGreaterThan(0);
      expect(sign!.tip.length).toBeGreaterThan(1);
      sign!.uv.forEach((v, i) => expect(v * c.size[i % 2]).toBeCloseTo(sign!.box[i]));
      expect(rest).toEqual({ ...c, tones: rest.tones, light: rest.light });
    }
  });

  it("has a colour for everyone on a card, and light of those colours; a signed card's light is one of its own", () => {
    const bright = (list: CardInfo["light"]) => list.every((t) => Math.max(...t) === 1 && t.every((v) => v > 0));
    for (const c of art.cards) {
      expect(c.stand.length).toBe(c.characters.length);
      expect(c.tones.length).toBe(c.stand.length);
      expect(c.tones.every((t) => t.length === 3)).toBe(true);
      expect(c.light.length).toBe(c.tones.length);
      expect(bright(c.light)).toBe(true);
      const signed = art.signed(c.id);
      if (!signed) continue;
      expect(signed.tones).toEqual([signed.tones[0], ...c.tones]);
      expect(signed.light.length).toBe(1);
      expect(bright(signed.light)).toBe(true);
      expect(signed.light[0]).not.toEqual(c.light[0]);
    }
  });

  it("writes each signature inside its place", () => {
    for (const sign of Object.values(art.signs)) {
      const [x, y, w, h] = sign.box;
      for (const at of sign.tip) {
        if (!at) continue;
        expect(at[0]).toBeGreaterThanOrEqual(x - 1);
        expect(at[0]).toBeLessThanOrEqual(x + w + 1);
        expect(at[1]).toBeGreaterThanOrEqual(y - 1);
        expect(at[1]).toBeLessThanOrEqual(y + h + 1);
      }
    }
  });

  it("prints its box in the colours of its board", () => {
    picture(art.boxInk);
    if (art.boxGround) picture(art.boxGround);
    for (const c of [art.look.box, art.look.rub]) {
      expect(c.length).toBe(3);
      expect(c.every((v) => v >= 0 && v <= 1)).toBe(true);
    }
  });

  it("has a whole stage or none", () => {
    if (!art.stage) return;
    const { focus, stages, sheets, covers, depth, title, look, pieces } = art.stage;
    const all = [...focus, ...stages, ...sheets, ...covers, depth, title];
    for (const url of all) picture(url);
    expect(new Set(all).size).toBe(focus.length * 4 + 2);
    expect(focus.length).toBeGreaterThan(2);
    for (const list of [stages, sheets, covers]) expect(list.length).toBe(focus.length);
    expect(pieces.cuts.length).toBeGreaterThan(0);
    for (const c of pieces.cuts) {
      for (const [x, y, w, h] of [c.in, c.on]) expect(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1).toBe(true);
      expect(c.near.length).toBe(4);
    }
    for (const c of [look.dark, look.mist, look.light, ...look.ground]) {
      expect(c.length).toBe(3);
      expect(c.every((v) => v >= 0 && v <= 1)).toBe(true);
    }
    expect(look.ground.length).toBe(2);
    expect(look.lamps.length).toBe(3);
    for (const at of look.lamps) expect(at.every((v) => v > 0 && v < 1)).toBe(true);
  });

  it("uses the orientation of the printed card", () => {
    for (const c of art.cards) {
      const printed = series.cards.find((card) => card.id === c.id)!;
      expect(c.land).toBe(printed.wide ?? (c.kind !== "solo"));
      expect(Math.min(...c.size)).toBe(1080);
    }
  });
});

describe("the stage's lamps", () => {
  it("take the colours of a series' members as they stand, and light two of two members together", async () => {
    const { memberLight } = await import("./art");
    const three = memberLight("solo");
    expect(three.tones).toHaveLength(3);
    expect(three.turns).toBe(1);
    const look = { members: ["gladys", "fiona"] } as unknown as Parameters<typeof memberLight>[1];
    expect(memberLight("solo", look).tones).toHaveLength(2);
    expect(memberLight("duo", look).turns).toBe(3);
    expect(memberLight("duo").turns).toBe(2);
    expect(memberLight("sign", look).tones).toHaveLength(1);
  });
});
