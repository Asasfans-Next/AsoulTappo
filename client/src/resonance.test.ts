import { expect, it } from "vitest";
import { getCard, manifest } from "./manifest";
import { craftCost, getItem, ownsCharacter } from "./items";
import { bannerBaseRates, bannerLeft, bannerRates, baseRates, commonKindRates, defaultPoolId, effectiveRates, featuredItems, heldItems, inAnyPool, isHeld, leftToFind, pityOpen, poolDone, poolFor, poolOf, runningBanners, standingPool, tiersIn, type ResonancePool } from "./resonance";
import { economy, setEconomy } from "./stores/economy";
import { exampleEconomy } from "./test/economy";
import { realPoolCounts, realPoolSize } from "./test/pool";

const R = exampleEconomy.resonance.rates;
const W = exampleEconomy.resonance.commonKindWeights;

it("builds one all-member pool of distinct items", () => {
  const p = poolOf();
  expect(Object.fromEntries(Object.entries(p).map(([r, items]) => [r, items.length]))).toEqual(realPoolCounts());
  expect(new Set(Object.values(p).flat().map((i) => i.id)).size).toBe(realPoolSize());
  // Holo versions come from their card's draws, never from a tier of the pool.
  expect(Object.values(p).flat().some((i) => i.id.startsWith("holo:"))).toBe(false);
  expect(p.limited.every((i) => i.kind === "card" && getCard(i.ref)?.series.startsWith("wardrobe-"))).toBe(true);
  // the economy names no craft price for them
  expect(p.limited.map(craftCost).every((c) => c === null)).toBe(true);
});
it("splits common between cards and ordinary emotes by their weights", () => {
  const p = poolOf();
  const owned = Object.fromEntries(p.common.filter((i) => i.kind === "card").map((i) => [i.id, 1]));
  for (const items of [{}, owned]) {
    const rates = commonKindRates(p, items);
    expect(rates.card).toBeCloseTo(R.common * W.card / (W.card + W.emote));
    expect(rates.emote).toBeCloseTo(R.common * W.emote / (W.card + W.emote));
  }
  for (const tier of ["legendary", "skin", "epic", "rare", "uncommon", "limited"] as const) {
    for (const item of p[tier]) owned[item.id] = 1;
  }
  // The hidden tier keeps its odds for repeats; the other completed tiers go to common.
  const common = 100 - R.epic;
  expect(commonKindRates(p, owned).card).toBeCloseTo(common * W.card / (W.card + W.emote));
  expect(commonKindRates(p, owned).emote).toBeCloseTo(common * W.emote / (W.card + W.emote));
});
it("moves exactly the completed tier weights into common and keeps the total at 100", () => {
  const p = poolOf();
  for (const tier of ["legendary", "skin", "rare", "uncommon", "limited"] as const) {
    const owned = Object.fromEntries(p[tier].map((i) => [i.id, 1]));
    const rates = effectiveRates(p, owned);
    expect(rates[tier]).toBe(0);
    expect(rates.common).toBeCloseTo(R.common + economy.value!.resonance.rates[tier]!);
    expect(Object.values(rates).reduce((a, b) => a + b)).toBeCloseTo(100);
  }
});
it("keeps the hidden tier's odds once it is complete, for repeats", () => {
  const p = poolOf();
  const rates = effectiveRates(p, Object.fromEntries(p.epic.map((i) => [i.id, 1])));
  expect(rates.epic).toBe(economy.value!.resonance.rates.epic);
  expect(rates.common).toBeCloseTo(R.common);
});
it("gives the limited tier no odds on a server that does not name it", () => {
  const { limited, ...rest } = R;
  setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, rates: { ...rest, common: R.common + limited! } } });
  try {
    expect(baseRates().limited).toBe(0);
    const rates = effectiveRates(poolOf(), {});
    expect(rates.limited).toBe(0);
    expect(rates.common).toBeCloseTo(R.common + limited!);
    expect(Object.values(rates).reduce((a, b) => a + b)).toBeCloseTo(100);
  } finally {
    setEconomy(exampleEconomy);
  }
});
it("includes shared member cards exactly once", () => {
  const shared = manifest.cards.filter((c) => c.characters.length === 2);
  expect(shared).toHaveLength(3);
  for (const c of shared) {
    expect(Object.values(poolOf()).flat().filter((i) => i.id === `card:${c.id}`)).toHaveLength(1);
  }
});
it("original members are owned and skin ownership comes from collection", () => {
  for (const m of manifest.characters) expect(ownsCharacter(m.name, {})).toBe(true);
  for (const s of manifest.skins) {
    expect(ownsCharacter(s.name, {})).toBe(false);
    expect(ownsCharacter(s.name, { [`char:${s.name}`]: 1 })).toBe(true);
    expect(craftCost(getItem(`char:${s.name}`)!)).toBeNull();
  }
  expect(craftCost(getItem(`card:${manifest.cards.find((c) => c.rarity === "common")!.id}`)!)).toBe(480);
});

// ---- limited pools
const T0 = Date.UTC(2026, 10, 21, 4);
const SKINS = ["char:嘉然然龙", "char:乃琳法师"];
const BANNER = { id: "forms", name: "双形态", start: T0 / 1000, end: T0 / 1000 + 7 * 86400, items: SKINS, rate: 5, pity: 90 };
function withBanner(run: () => void) {
  setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, banners: [BANNER], held: SKINS } });
  try { run(); } finally { setEconomy(exampleEconomy); }
}
it("keeps what a limited pool holds out of the standing pool and out of crafting", () => {
  withBanner(() => {
    const p = poolOf(heldItems());
    expect(p.skin).toHaveLength(poolOf().skin.length - SKINS.length);
    expect(Object.values(p).flat().some((i) => SKINS.includes(i.id))).toBe(false);
    expect(isHeld(SKINS[0]!)).toBe(true);
    const card = poolOf().common.find((i) => i.kind === "card")!;
    expect(craftCost(card)).not.toBeNull();
    setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, held: [card.id] } });
    expect(craftCost(card)).toBeNull();
  });
  expect(heldItems().size).toBe(0);
});
it("keeps a tier at 0 out of the standing pool and sends its cards to the banner that rates it", () => {
  const rates = { ...R, limited: 0, common: R.common + R.limited! };
  const banner = { ...BANNER, rates: { limited: 5 } };
  setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, rates, banners: [banner] } });
  try {
    const card = poolOf().limited[0]!;
    expect(standingPool().limited).toEqual([]);
    expect(standingPool().common.length).toBe(poolOf().common.length);
    expect(tiersIn(baseRates())).not.toContain("limited");
    expect(tiersIn(bannerBaseRates(banner))).toContain("limited");
    expect(poolFor(card.id, T0)).toBe("forms");
    expect(inAnyPool(card.id, T0)).toBe(true);
    // No banner running: nowhere but the standing pool to send it, and nothing gives it.
    expect(poolFor(card.id, T0 - 1)).toBe("");
    expect(inAnyPool(card.id, T0 - 1)).toBe(false);
    expect(inAnyPool(poolOf().legendary[0]!.id, T0 - 1)).toBe(true);
  } finally {
    setEconomy(exampleEconomy);
  }
  // At the example's own odds the tier is in the standing pool.
  expect(standingPool().limited.length).toBe(poolOf().limited.length);
  expect(poolFor(poolOf().limited[0]!.id, T0)).toBe("");
  expect(inAnyPool(poolOf().limited[0]!.id, T0)).toBe(true);
});
it("runs a banner between its start and its end", () => {
  withBanner(() => {
    expect(runningBanners(T0 - 1)).toEqual([]);
    expect(runningBanners(T0).map((b) => b.id)).toEqual(["forms"]);
    expect(runningBanners(T0 + 7 * 86400_000)).toEqual([]);
    expect(poolFor(SKINS[1]!, T0)).toBe("forms");
    expect(poolFor(SKINS[1]!, T0 - 1)).toBe("");
    expect(poolFor("char:嘉然山海经", T0)).toBe("");
    expect(featuredItems(BANNER).map((i) => i.name)).toEqual(["嘉然然龙", "乃琳法师"]);
  });
});
it("opens 好戏开场 ahead of Aulos during their overlap while keeping the tab order", () => {
  const aulos = { ...BANNER, id: "dawn-2026-12", name: "Aulos" };
  const circus = { ...BANNER, id: "circus-2026-12", name: "好戏开场", start: aulos.start + 86400, end: aulos.end + 86400 };
  setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, banners: [aulos, circus] } });
  try {
    expect(defaultPoolId(runningBanners(T0))).toBe(aulos.id);
    const both = runningBanners(circus.start * 1000);
    expect(defaultPoolId(both)).toBe(circus.id);
    expect(both.map((b) => b.id)).toEqual([aulos.id, circus.id]);
    expect(defaultPoolId(runningBanners(circus.end * 1000))).toBe("");
  } finally { setEconomy(exampleEconomy); }
});
it("counts a banner's time down in days, hours and minutes", () => {
  const end = BANNER.end * 1000;
  expect(bannerLeft(BANNER, T0)).toBe("7 天");
  expect(bannerLeft(BANNER, end - (6 * 24 + 13) * 3600_000 + 60_000)).toBe("6 天 12 小时");
  expect(bannerLeft(BANNER, end - 5 * 3600_000)).toBe("5 小时 0 分");
  expect(bannerLeft(BANNER, end - 90_000)).toBe("2 分钟");
  expect(bannerLeft(BANNER, end + 1)).toBe("0 分钟");
});
it("takes a banner's rate from common until the save has every featured item", () => {
  withBanner(() => {
    const p = poolOf(heldItems());
    const { featured, tiers } = bannerRates(BANNER, p, {});
    expect(featured).toBe(5);
    expect(tiers.common).toBeCloseTo(R.common - 5);
    expect(featured + Object.values(tiers).reduce((a, b) => a + b)).toBeCloseTo(100);
    const whole = bannerRates(BANNER, p, Object.fromEntries(SKINS.map((id) => [id, 1])));
    expect(whole.featured).toBe(0);
    expect(whole.tiers.common).toBeCloseTo(R.common);
  });
});
it("keeps a pity open for featured items the banner shares a tier with", () => {
  withBanner(() => {
    const { rate: _rate, pity: _pity, ...plain } = BANNER;
    const shared = { ...plain, rates: { skin: 0.3 }, share: 50 };
    const p = poolOf(heldItems());
    const owned: Record<string, number> = Object.fromEntries(p.skin.map((i) => [i.id, 1]));
    expect(pityOpen("skin", p, {}, null)).toBe(true);
    // Every standing skin found: nothing left in the standing pool, the featured ones left in the banner.
    expect(pityOpen("skin", p, owned, null)).toBe(false);
    expect(pityOpen("skin", p, owned, shared)).toBe(true);
    // A banner with a tier of its own (rate) and no share does not keep the skin tier in the roll.
    expect(pityOpen("skin", p, owned, plain)).toBe(false);
    for (const id of SKINS) owned[id] = 1;
    expect(pityOpen("skin", p, owned, shared)).toBe(false);
  });
});
it("reads a banner's own odds and the tiers its featured items share", () => {
  withBanner(() => {
    const { rate: _rate, ...plain } = BANNER;
    const shared = { ...plain, rates: { skin: 3, limited: 5 }, share: 40 };
    const base = bannerBaseRates(shared);
    expect(base.skin).toBe(3);
    expect(base.limited).toBe(5);
    expect(Object.values(base).reduce((a, b) => a + b)).toBeCloseTo(100);
    const p = poolOf(heldItems());
    expect(bannerRates(shared, p, {}).shared).toEqual([{ rarity: "skin", rate: 40 }]);
    // Every standing skin found: the tier stays for the featured ones.
    const owned = Object.fromEntries(p.skin.map((i) => [i.id, 1]));
    const now = bannerRates(shared, p, owned);
    expect(now.featured).toBe(0);
    expect(now.shared).toEqual([{ rarity: "skin", rate: 100 }]);
    expect(now.tiers.skin).toBe(3);
    // The last skin drawn there was a standing one: the next is featured, whatever is left of the standing ones.
    expect(bannerRates(shared, p, {}, ["skin"]).shared).toEqual([{ rarity: "skin", rate: 100 }]);
    for (const id of SKINS) owned[id] = 1;
    expect(bannerRates(shared, p, owned, ["skin"]).shared).toEqual([]);
    const whole = bannerRates(shared, p, owned);
    expect(whole.shared).toEqual([]);
    expect(whole.tiers.skin).toBe(exampleEconomy.resonance.repeatTiers?.includes("skin") ? 3 : 0);
  });
});

// ---- holo versions
const HOLO_CARDS = manifest.cards.filter((c) => c.holo);
const HOLO_CARD = HOLO_CARDS[0]!;
/** Every item of [pool] and every holo version but those of the cards [lacking] names. */
function wholeSave(pool: ResonancePool, ...lacking: string[]): Record<string, number> {
  const owned: Record<string, number> = Object.fromEntries(Object.values(pool).flat().map((i) => [i.id, 1]));
  for (const c of HOLO_CARDS) if (!lacking.includes(c.id)) owned[`holo:${c.id}`] = 1;
  return owned;
}
it("keeps the pool open while the save lacks a holo version the server deals", () => {
  expect(exampleEconomy.resonance.holoChance).toBeGreaterThan(0);
  const p = standingPool();
  const item = getItem(`card:${HOLO_CARD.id}`)!;
  expect(poolDone(p, wholeSave(p), baseRates())).toBe(true);
  expect(leftToFind(item, wholeSave(p))).toBe(false);
  const lacking = wholeSave(p, HOLO_CARD.id);
  expect(poolDone(p, lacking, baseRates())).toBe(false);
  expect(leftToFind(item, lacking)).toBe(true);
  // The tiers keep their odds as they were: the holo cards are common ones.
  expect(effectiveRates(p, lacking)).toEqual(effectiveRates(p, wholeSave(p)));
  // A server that sends no holo chance (none in its economy, or a client too old for them): nothing is left.
  const { holoChance: _chance, ...rest } = exampleEconomy.resonance;
  setEconomy({ ...exampleEconomy, resonance: rest });
  try {
    expect(poolDone(p, lacking, baseRates())).toBe(true);
    expect(leftToFind(item, lacking)).toBe(false);
  } finally {
    setEconomy(exampleEconomy);
  }
});
it("keeps a limited pool open while the save lacks a holo version", () => {
  withBanner(() => {
    const p = poolOf(heldItems());
    const owned = { ...wholeSave(p, HOLO_CARD.id), ...Object.fromEntries(SKINS.map((id) => [id, 1])) };
    expect(poolDone(p, owned, bannerBaseRates(BANNER))).toBe(false);
    owned[`holo:${HOLO_CARD.id}`] = 1;
    expect(poolDone(p, owned, bannerBaseRates(BANNER))).toBe(true);
  });
});
it("keeps a tier in the roll while one of its cards lacks its holo version", () => {
  // A card with a holo version put in a tier that rolls no repeats.
  const p = poolOf();
  const pool = { ...p, limited: [...p.limited, getItem(`card:${HOLO_CARD.id}`)!] };
  const owned = wholeSave(pool, HOLO_CARD.id);
  expect(effectiveRates(pool, owned).limited).toBe(R.limited);
  expect(pityOpen("limited", pool, owned)).toBe(true);
  owned[`holo:${HOLO_CARD.id}`] = 1;
  expect(effectiveRates(pool, owned).limited).toBe(0);
  expect(pityOpen("limited", pool, owned)).toBe(false);
});
it("counts common once a pool without odds of its own there gets a finished tier's", () => {
  // Every tier but the limited one at 0: common's odds come from the limited tier once its cards are all owned.
  const { rate: _rate, pity: _pity, ...plain } = BANNER;
  const banner = { ...plain, rates: { legendary: 0, skin: 0, epic: 0, rare: 0, uncommon: 0, limited: 100 }, share: 50 };
  withBanner(() => {
    const p = poolOf(heldItems());
    expect(bannerBaseRates(banner).common).toBe(0);
    const owned = { ...wholeSave(p, HOLO_CARD.id), ...Object.fromEntries(SKINS.map((id) => [id, 1])) };
    expect(bannerRates(banner, p, owned).tiers.common).toBe(100);
    expect(poolDone(p, owned, bannerBaseRates(banner))).toBe(false);
    owned[`holo:${HOLO_CARD.id}`] = 1;
    expect(poolDone(p, owned, bannerBaseRates(banner))).toBe(true);
  });
});
it("keeps a shared tier at the banner's share while one of its cards lacks its holo version", () => {
  const card = `card:${manifest.cards.find((c) => c.rarity === "common" && !c.holo)!.id}`;
  const banner = { id: "plain", name: "普通", start: T0 / 1000, end: T0 / 1000 + 86400, items: [card], share: 40 };
  setEconomy({ ...exampleEconomy, resonance: { ...exampleEconomy.resonance, banners: [banner], held: [card] } });
  try {
    const p = poolOf(heldItems());
    const owned = wholeSave(p, HOLO_CARD.id);
    expect(owned[card]).toBeUndefined();
    expect(bannerRates(banner, p, owned).shared).toEqual([{ rarity: "common", rate: 40 }]);
    // Only the featured card is left: a common draw is featured for certain.
    owned[`holo:${HOLO_CARD.id}`] = 1;
    expect(bannerRates(banner, p, owned).shared).toEqual([{ rarity: "common", rate: 100 }]);
  } finally {
    setEconomy(exampleEconomy);
  }
});
