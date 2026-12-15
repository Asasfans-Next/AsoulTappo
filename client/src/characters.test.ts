import { describe, expect, it } from "vitest";
import { characters, formReach, getCharacter, headAnchor, PET_BASE } from "./characters";
import { starterEmotesOf } from "./items";

describe("skins", () => {
  it("take missing layers from the member", () => {
    const skin = characters["贝拉山海经"]!;
    const base = characters["贝拉"]!;
    expect(skin.bg).not.toBe(base.bg);
    expect([skin.keyboard, skin.mouse, skin.leftClick, skin.rightClick])
      .toEqual([base.keyboard, base.mouse, base.leftClick, base.rightClick]);
  });
  it("follow the member's head anchor and starter emotes", () => {
    expect(headAnchor("贝拉山海经")).toEqual(headAnchor("贝拉"));
    expect(starterEmotesOf("贝拉山海经")).toEqual(starterEmotesOf("贝拉"));
  });
  it("show the member when this client does not have the skin", () => {
    expect(getCharacter("思诺新皮肤")).toBe(characters["思诺"]);
  });
  it("keep an official poster to the skin whose folder has one", () => {
    expect(Object.values(characters).filter((c) => c.poster).map((c) => c.name)).toEqual(["嘉然Aulos", "心宜2026生日"]);
  });
  it("keep the poster's title lettering with what it reads", () => {
    expect(Object.values(characters).filter((c) => c.posterTitle).map((c) => [c.name, c.posterTitle!.text]))
      .toEqual([["嘉然Aulos", "Aulos"], ["嘉然好戏开场", "好戏开场"], ["心宜2026生日", "心之轨迹"]]);
    expect(characters["心宜2026生日"]!.posterTitle!.src).toBeTruthy();
    // The Aulos lettering is wider than the slot's default; it says how much. It is drawn for a digital jitter.
    expect(characters["嘉然Aulos"]!.posterTitle!.ratio).toBeGreaterThan(1);
    expect(Object.values(characters).filter((c) => c.posterTitle?.jitter).map((c) => c.name)).toEqual(["嘉然Aulos"]);
    // It is drawn burning, its flames playing under it.
    expect(Object.values(characters).filter((c) => c.posterTitle?.flame).map((c) => c.name)).toEqual(["嘉然Aulos"]);
  });
  it("keep 好戏开场's landscape key visual, its layout and its PV with the series' first skin", () => {
    expect(Object.values(characters).filter((c) => c.posterWide || c.posterWhole).map((c) => c.name)).toEqual(["嘉然好戏开场"]);
    const c = characters["嘉然好戏开场"]!;
    expect(c.posterWide && c.posterWhole && c.wideFilm).toBeTruthy();
    expect(c.wideLayout?.look).toBe("circus");
    // The PV ends on the cut: the 16:9 picture without its top 104 of 1080 rows, where the official watermark lies in
    // the PV. The layout's cut and the picture's lettering say so.
    expect(c.wideLayout?.whole).toMatchObject({ left: 0, width: 1 });
    expect(c.wideLayout!.whole!.ratio).toBeCloseTo(1920 / 976, 3);
    expect(c.wideLayout!.whole!.top).toBeCloseTo(104 / 1080, 3);
    expect(c.posterTitle?.whole).toHaveLength(3);
    // Its title as the PV animates it, with a quiet frame, on a canvas around the lettering's that takes in the film
    // strips behind it.
    expect(Object.values(characters).filter((c) => c.posterTitle?.motion).map((c) => c.name)).toEqual(["嘉然好戏开场"]);
    const box = c.posterTitle!.motion!.box;
    expect(c.posterTitle!.motion!.src && c.posterTitle!.motion!.still).toBeTruthy();
    expect(box[0]).toBeLessThan(0);
    expect(box[1]).toBeLessThan(0);
    expect(box[0] + box[2]).toBeGreaterThan(1);
    expect(box[1] + box[3]).toBeGreaterThan(1);
    expect(Object.values(characters).filter((c) => c.wideFilm).map((c) => c.name)).toEqual(["嘉然好戏开场"]);
    // Its members' skins lend nothing of it to their members.
    expect(characters["嘉然"]!.posterWide).toBeUndefined();
  });
  it("keep a clip of the official PV to the skin whose folder has one, and to no skin borrowing its member's", () => {
    expect(Object.values(characters).filter((c) => c.pv).map((c) => c.name)).toEqual(["心宜2026生日"]);
    expect(characters["心宜"]!.pv).toBeUndefined();
  });
  it("keep the Aulos stage video and its camera with the series' poster, and a full-length picture to each of its skins", async () => {
    expect(Object.values(characters).filter((c) => c.stage).map((c) => c.name)).toEqual(["嘉然Aulos"]);
    // The camera says where the member followed stands for each frame of the whole song, framing the logo until the
    // first bar line.
    const cam = await characters["嘉然Aulos"]!.stage!.camera();
    expect(cam.x.length).toBeGreaterThan(178 * cam.fps);
    expect(cam.intro.end).toBeCloseTo(197 / 30, 3);
    expect(Math.min(...cam.x)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...cam.x)).toBeLessThanOrEqual(cam.width);
    expect(Object.values(characters).filter((c) => c.standee).map((c) => c.name).sort())
      .toEqual(["乃琳Aulos", "嘉然Aulos", "贝拉Aulos"].sort());
    expect(characters["嘉然"]!.standee).toBeUndefined();
  });
  it.each([["贝拉2025生日", "贝拉"], ["嘉然2025生日", "嘉然"], ["乃琳2025生日", "乃琳"], ["心宜2026生日", "心宜"]])("ships %s with previews and %s's input layers", (name, member) => {
    const skin = characters[name]!;
    const base = characters[member]!;
    expect(getCharacter(skin.name)).toBe(skin);
    expect(skin.bg).not.toBe(base.bg);
    expect(skin.bgSmall).not.toBe(skin.bg);
    expect(skin.bgMedium).not.toBe(skin.bg);
    expect(skin.portrait).toBeTruthy();
    expect([skin.keyboard, skin.mouse, skin.leftClick, skin.rightClick])
      .toEqual([base.keyboard, base.mouse, base.leftClick, base.rightClick]);
  });
});

describe("two-form skins", () => {
  it.each([
    ["嘉然然龙", "嘉然"],
    ["乃琳法师", "乃琳"],
    ["贝拉炎头队长", "贝拉"],
    ["嘉然Aulos", "嘉然"],
    ["乃琳Aulos", "乃琳"],
    ["贝拉Aulos", "贝拉"],
  ])("ship %s with both pictures and %s's input layers", (name, member) => {
    const skin = characters[name]!;
    const base = characters[member]!;
    expect(skin.form).toBeTruthy();
    expect(skin.form!.bg).not.toBe(skin.bg);
    expect(skin.form!.bgSmall).not.toBe(skin.form!.bg);
    expect(skin.form!.bgMedium).not.toBe(skin.form!.bg);
    expect(skin.portrait).toBeTruthy();
    expect([skin.keyboard, skin.mouse, skin.leftClick, skin.rightClick])
      .toEqual([base.keyboard, base.mouse, base.leftClick, base.rightClick]);
  });
  it("are the only skins with a second picture", () => {
    expect(Object.values(characters).filter((c) => c.form).map((c) => c.name).sort())
      .toEqual(["乃琳法师", "乃琳Aulos", "嘉然然龙", "嘉然Aulos", "贝拉炎头队长", "贝拉Aulos"].sort());
  });
  it("tear into the other form only for the Aulos series", () => {
    expect(Object.values(characters).filter((c) => c.form?.glitch).map((c) => c.name).sort())
      .toEqual(["乃琳Aulos", "嘉然Aulos", "贝拉Aulos"].sort());
  });
  it("are the only skins with a moving part", () => {
    expect(Object.values(characters).filter((c) => c.form?.loop).map((c) => c.name).sort())
      .toEqual(["乃琳法师", "嘉然然龙", "贝拉炎头队长"].sort());
  });
  // A loop may reach past the top (贝拉炎头队长's flame) or the right edge (嘉然然龙's open wing) of the picture; the
  // pet draws it outside its box.
  it("draw the armillary behind the figure and the artist-clipped wings and flame over it", () => {
    expect(Object.values(characters).filter((c) => c.form?.loop?.behind).map((c) => c.name).sort())
      .toEqual(["乃琳法师"]);
  });
  it("summon only 乃琳法师's armillary; the others fade in", () => {
    expect(Object.values(characters).filter((c) => c.form?.loop?.entrance).map((c) => [c.name, c.form!.loop!.entrance]))
      .toEqual([["乃琳法师", "summon"]]);
  });

  it.each(["贝拉炎头队长", "乃琳法师", "嘉然然龙"])("loop the moving part of %s over its second picture", (name) => {
    const loop = characters[name]!.form!.loop!;
    expect(loop.src).toBeTruthy();
    expect(loop.frames).toBeGreaterThan(1);
    expect(loop.ms).toBeGreaterThan(0);
    expect(loop.x).toBeGreaterThanOrEqual(0);
    expect(loop.x + loop.w).toBeLessThanOrEqual(loop.width * 1.25);
    expect(loop.y + loop.h).toBeLessThanOrEqual(loop.height);
  });
  it("keep room on the right only for a loop past the right edge", () => {
    expect(formReach("嘉然然龙")).toBeGreaterThan(0);
    expect(formReach("嘉然然龙")).toBeLessThanOrEqual(PET_BASE.width * 0.25);
    expect([formReach("乃琳法师"), formReach("贝拉炎头队长"), formReach("嘉然")]).toEqual([0, 0, 0]);
  });
});
