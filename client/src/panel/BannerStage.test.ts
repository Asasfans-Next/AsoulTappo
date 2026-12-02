import { afterEach, expect, it, vi } from "vitest";
import { createSSRApp, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { characters } from "../characters";
import { manifest } from "../manifest";
import { setEconomy, type Banner } from "../stores/economy";
import { settings } from "../stores/settings";
import { readSpotlight, signalUp, spotlightShown } from "../stores/spotlight";
import { reducedMotion } from "../stores/theme";
import { exampleEconomy } from "../test/economy";

// The stage's lifecycle is never run: there is no DOM here to mount it in.
vi.mock("vue", async (original) => ({
  ...(await original<typeof import("vue")>()),
  onMounted: () => {},
  onActivated: () => {},
  onDeactivated: () => {},
  onBeforeUnmount: () => {},
}));

afterEach(() => {
  vi.unstubAllGlobals();
  setEconomy(exampleEconomy);
});

interface Stage {
  raised: Ref<boolean>; showcased: Ref<boolean>; soleShow: Ref<boolean>; posterArt: Ref<string>; washArt: Ref<string>; titleArt: Ref<string>;
  pvArt: Ref<string>; pvOn: Ref<boolean>; pvEnd: () => void; peek: Ref<unknown>;
  memories: Ref<{ kind: string; src: string }[]>;
  wide: Ref<boolean>; wideArt: Ref<string>; keysGround: Ref<string>; developing: Ref<boolean>; whole: Ref<boolean>; tears: Ref<boolean>;
  titleJitters: Ref<boolean>; night: Ref<boolean>; standee: Ref<{ src: string; color: string } | null>;
  stageClip: Ref<{ src: string } | undefined>; filming: Ref<boolean>; landing: Ref<boolean>; skip: Ref<boolean>;
  openingEnd: () => void; filmSeen: () => void; filmLand: () => void; filmLanded: () => void;
}

async function stage(banner: Banner, paused = false): Promise<Stage> {
  setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, banners: [banner], held: banner.items } });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("removeEventListener", () => {});
  const { default: BannerStage } = await import("./BannerStage.vue");
  let bindings!: Stage;
  await renderToString(createSSRApp({
    setup() {
      bindings = BannerStage.setup!({ banner, busy: false, paused } as never, { emit() {}, expose() {}, attrs: {}, slots: {} } as never) as never;
      return () => null;
    },
  }));
  return bindings;
}

const pool = (id: string, item: string, rates: Banner["rates"]): Banner =>
  ({ id, name: id, start: 0, end: 4e9, items: [item], rates, share: 50 });

it("spreads the official poster of the skin on show over the left, and sits the skin on the paper", async () => {
  const s = await stage(pool("heart-trail", "char:心宜2026生日", { skin: 0.3 }));
  expect(s.raised.value).toBe(false);
  expect(s.showcased.value).toBe(true);
  expect(s.posterArt.value).toBe(characters["心宜2026生日"]!.poster);
  // With a single item the paper's middle shows it: no standee repeats it, and it does not peek over the paper.
  expect(s.soleShow.value).toBe(true);
  expect(s.peek.value).toBe(null);
  const card = await stage({ ...pool("birthday", "char:心宜2025生日", { skin: 0.3 }), name: "生日" });
  expect(card.peek.value).not.toBe(null);
});

it("plays the PV of the skin on show where the poster spreads, until it ends", async () => {
  const s = await stage(pool("heart-trail", "char:心宜2026生日", { skin: 0.3 }));
  expect(s.pvArt.value).toBe(characters["心宜2026生日"]!.pv);
  expect(s.pvOn.value).toBe(true);
  // The clip ending, failing or stalling brings the poster in.
  s.pvEnd();
  expect(s.pvOn.value).toBe(false);
  // Without a clip, or with motion reduced, the poster is all there is.
  const birthday = await stage(pool("birthday", "char:心宜2025生日", { skin: 0.3 }));
  expect(birthday.pvArt.value).toBe("");
  expect(birthday.pvOn.value).toBe(false);
  reducedMotion.value = true;
  try {
    const calm = await stage(pool("heart-trail", "char:心宜2026生日", { skin: 0.3 }));
    expect(calm.pvOn.value).toBe(false);
  } finally {
    reducedMotion.value = false;
  }
});

it("names the pool with the poster's title lettering only where the lettering reads the pool's name", async () => {
  const lettering = characters["心宜2026生日"]!.posterTitle!.src;
  const named = await stage({ ...pool("heart-trail", "char:心宜2026生日", { skin: 0.3 }), name: "心之轨迹" });
  expect(named.titleArt.value).toBe(lettering);
  expect(named.titleJitters.value).toBe(false);
  const other = await stage({ ...pool("rerun", "char:心宜2026生日", { skin: 0.3 }), name: "复刻共鸣" });
  expect(other.titleArt.value).toBe("");
  const plain = await stage({ ...pool("birthday", "char:心宜2025生日", { skin: 0.3 }), name: "心之轨迹" });
  expect(plain.titleArt.value).toBe("");
  // Its pale lines are drawn for the poster: where the poster does not spread, the name is set in type.
  const dealt = await stage({ ...pool("heart-dealt", "char:心宜2026生日", { limited: 6 }), name: "心之轨迹" });
  expect(dealt.showcased.value).toBe(false);
  expect(dealt.titleArt.value).toBe("");
});

it("lays the member's cards and emotes out as a scrapbook beside the poster, and nowhere else", async () => {
  const s = await stage(pool("heart-trail", "char:心宜2026生日", { skin: 0.3 }));
  const photos = s.memories.value.filter((m) => m.kind === "photo");
  const stickers = s.memories.value.filter((m) => m.kind === "sticker");
  const cards = manifest.cards.filter((c) => c.characters.includes("心宜"));
  const emotes = manifest.emoteSets.filter((set) => set.character === "心宜").flatMap((set) => set.emotes);
  expect(photos).toHaveLength(Math.min(6, cards.length));
  expect(stickers).toHaveLength(Math.min(6, emotes.length));
  // Her own cards come first.
  const own = cards.filter((c) => c.characters.length === 1).map((c) => c.id);
  expect(own.length).toBeGreaterThan(0);
  expect(photos.slice(0, own.length).every((p) => own.some((id) => p.src.includes(id)))).toBe(true);
  const birthday = await stage(pool("birthday", "char:心宜2025生日", { skin: 0.3 }));
  expect(birthday.memories.value).toEqual([]);
  const forms = await stage(pool("forms", "char:嘉然然龙", { limited: 6 }));
  expect(forms.memories.value).toEqual([]);
});

it("keeps the pearl card and its wash for a skin without a poster", async () => {
  const birthday = await stage(pool("birthday", "char:心宜2025生日", { skin: 0.3 }));
  expect(birthday.posterArt.value).toBe("");
  expect(birthday.washArt.value).toBe(characters["心宜2025生日"]!.bgSmall);
  expect(birthday.showcased.value).toBe(false);
  expect(birthday.soleShow.value).toBe(false);
  // A pool that raises the limited tier deals its cards instead of the pearl card.
  const forms = await stage(pool("forms", "char:嘉然然龙", { limited: 6 }));
  expect(forms.raised.value).toBe(true);
  expect(forms.posterArt.value).toBe("");
  expect(forms.washArt.value).toBe(characters["嘉然然龙"]!.bgSmall);
  expect(forms.showcased.value).toBe(false);
});

const dawn = (id: string, name = "Aulos"): Banner => ({
  id, name, start: 0, end: 4e9, items: ["char:嘉然Aulos", "char:乃琳Aulos", "char:贝拉Aulos"],
  rates: { skin: 0.3 }, share: 50,
});

// The Aulos series has no key visual yet (its poster is still being drawn): these give it one.
function withKeyVisual(run: () => Promise<void>) {
  return async () => {
    const skin = characters["嘉然Aulos"]!;
    skin.posterWide = "posterWide.webp";
    skin.posterWhole = "posterWhole.webp";
    try {
      await run();
    } finally {
      delete skin.posterWide;
      delete skin.posterWhole;
    }
  };
}

it("lays the Aulos pool on the night of its stage: its stage video, its title and its standees", async () => {
  // The new skins' takeover is over the panel (until a test below reads it): the film holds back.
  signalUp.value = true;
  const s = await stage(dawn("dawn-plain"));
  expect(s.wide.value).toBe(false);
  expect(s.showcased.value).toBe(true);
  expect(s.night.value).toBe(true);
  // The picked pool key is the night's black one.
  expect(s.keysGround.value).toBe("night");
  // The series' stage video and poster go with the stage whichever of its skins is on show; it has no PV.
  expect(s.posterArt.value).toBe(characters["嘉然Aulos"]!.poster);
  expect(s.stageClip.value?.src).toBe(characters["嘉然Aulos"]!.stage!.src);
  expect(s.pvArt.value).toBe("");
  expect(s.pvOn.value).toBe(false);
  expect(s.filming.value).toBe(false);
  expect(s.titleArt.value).toBe(characters["嘉然Aulos"]!.posterTitle!.src);
  expect(s.titleJitters.value).toBe(true);
  expect(s.standee.value?.src).toBe(characters["嘉然Aulos"]!.standee);
  // The standee stands where a scrapbook would lie.
  expect(s.memories.value).toEqual([]);
  // A pool of other skins keeps its paper and stands no one.
  const forms = await stage(pool("forms", "char:嘉然然龙", { limited: 6 }));
  expect(forms.night.value).toBe(false);
  expect(forms.standee.value).toBe(null);
  const heart = await stage(pool("heart-trail", "char:心宜2026生日", { skin: 0.3 }));
  expect(heart.night.value).toBe(false);
  expect(heart.stageClip.value).toBeUndefined();
  expect(heart.filming.value).toBe(false);
});

it("lays a series' key visual over the whole stage, with or without the pool's limited cards", withKeyVisual(async () => {
  const s = await stage(dawn("dawn-a"));
  expect(s.raised.value).toBe(false);
  expect(s.wide.value).toBe(true);
  expect(s.wideArt.value).toBe(characters["嘉然Aulos"]!.posterWide);
  expect(s.showcased.value).toBe(false);
  expect(s.posterArt.value).toBe("");
  // Its title lettering stands for the name, the pool keys stand on the picture, and nothing peeks over the paper.
  expect(s.titleArt.value).toBe(characters["嘉然Aulos"]!.posterTitle!.src);
  expect(s.keysGround.value).toBe("poster");
  expect(s.peek.value).toBe(null);
  // The skin on show tears into its other form: no ring goes out behind it. Its title jolts with a digital jitter.
  expect(s.tears.value).toBe(true);
  expect(s.titleJitters.value).toBe(true);
  const dealt = await stage({ ...dawn("dawn-f"), rates: { limited: 6, skin: 0.3 } });
  expect(dealt.raised.value).toBe(true);
  expect(dealt.wide.value).toBe(true);
  expect(dealt.showcased.value).toBe(false);
  const renamed = await stage(dawn("dawn-b", "复刻共鸣"));
  expect(renamed.titleArt.value).toBe("");
  expect(renamed.titleJitters.value).toBe(false);
  const forms = await stage(pool("forms", "char:嘉然然龙", { limited: 6 }));
  expect(forms.wide.value).toBe(false);
  expect(forms.keysGround.value).toBe("paper");
  expect(forms.tears.value).toBe(false);
}));

it("opens on the key visual once a pool after the app starts, and not under a dialog", withKeyVisual(async () => {
  // The new skins' takeover covers the panel: it waits for that too.
  expect(spotlightShown.value).toBe(true);
  expect((await stage(dawn("dawn-c"))).whole.value).toBe(false);
  readSpotlight();
  signalUp.value = false;
  const first = await stage(dawn("dawn-c"));
  expect(first.whole.value).toBe(true);
  expect(first.developing.value).toBe(true);
  // Its title jolts only once it is lit and in its place.
  expect(first.titleJitters.value).toBe(false);
  expect((await stage(dawn("dawn-c"))).whole.value).toBe(false);
  expect((await stage(dawn("dawn-d"), true)).whole.value).toBe(false);
  reducedMotion.value = true;
  try {
    expect((await stage(dawn("dawn-e"))).whole.value).toBe(false);
  } finally {
    reducedMotion.value = false;
  }
}));

it("opens the Aulos pool on its film over the whole panel each time, then pushes it into the stage", async () => {
  // After the new skins' spotlight has been read (the test above): a dialog over the panel holds the film back.
  settings.openingsSeen = [];
  try {
    const s = await stage(dawn("dawn-first"));
    // The film is up at once, in place of the PV. The first time it may not be cut short.
    expect(s.filming.value).toBe(true);
    expect(s.pvOn.value).toBe(false);
    expect(s.skip.value).toBe(false);
    expect(settings.openingsSeen).toEqual([]);
    // Played to its end, it has been seen.
    s.filmSeen();
    expect(settings.openingsSeen).toEqual(["嘉然Aulos"]);
    // Cut short or played through, it pushes into the stage as the page comes back.
    s.filmLand();
    expect(s.filming.value).toBe(false);
    expect(s.landing.value).toBe(true);
    s.filmLanded();
    expect(s.landing.value).toBe(false);
    // It plays each time the pool comes on screen, and once seen may be cut short at once.
    const again = await stage(dawn("dawn-again"));
    expect(again.filming.value).toBe(true);
    expect(again.skip.value).toBe(true);
    // Anything that stops the stage takes it away at once.
    again.openingEnd();
    expect(again.filming.value).toBe(false);
    // Muted from the action bar, the pool opens on its stage with no film.
    settings.stageMuted = true;
    const muted = await stage(dawn("dawn-muted"));
    expect(muted.filming.value).toBe(false);
    settings.stageMuted = false;
    // Reduced motion: no film.
    reducedMotion.value = true;
    const calm = await stage(dawn("dawn-calm"));
    expect(calm.filming.value).toBe(false);
  } finally {
    reducedMotion.value = false;
    settings.stageMuted = false;
    settings.openingsSeen = [];
  }
});
