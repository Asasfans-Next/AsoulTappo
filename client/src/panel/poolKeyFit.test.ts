import { afterEach, describe, expect, it, vi } from "vitest";
import { KEY_PAD, MIN_PAD, TIGHT_GAP, fitPoolKeys, poolKeyPad } from "./poolKeyFit";

/** The gap between keys as they are (`.pool-tabs`). */
const KEY_GAP = 8;

/** A name of four Chinese characters at 13px, and Aulos at 13px, as the panel lays them out. */
const FOUR = 52;
const AULOS = 36;
/** The room the pool keys have on a stage in the panel at 980×700. */
const ROOM = 356;
const width = (names: number[], pad: number, gap: number) =>
  names.reduce((sum, w) => sum + w + 2 * pad, 0) + (names.length - 1) * gap;

describe("pool keys in one row", () => {
  it("draws five keys in to fit the row, on the tighter gap", () => {
    const names = [FOUR, FOUR, FOUR, FOUR, AULOS];
    expect(width(names, KEY_PAD, KEY_GAP)).toBeGreaterThan(ROOM);
    const pad = poolKeyPad(ROOM, names)!;
    expect(pad).toBeGreaterThanOrEqual(MIN_PAD);
    expect(pad).toBeLessThan(KEY_PAD);
    expect(pad * 4).toBe(Math.round(pad * 4));
    expect(width(names, pad, TIGHT_GAP)).toBeLessThanOrEqual(ROOM);
    expect(width(names, pad + 0.25, TIGHT_GAP)).toBeGreaterThan(ROOM - 0.5);
  });

  it("fits five names of four characters", () => {
    const names = [FOUR, FOUR, FOUR, FOUR, FOUR];
    const pad = poolKeyPad(ROOM, names)!;
    expect(pad).toBe(7);
    expect(width(names, pad, TIGHT_GAP)).toBeLessThanOrEqual(ROOM);
  });

  it("lets keys that would go under the least padding wrap as they are", () => {
    expect(poolKeyPad(ROOM, [FOUR, FOUR, FOUR, FOUR, FOUR, FOUR])).toBeNull();
    expect(poolKeyPad(ROOM, [FOUR, FOUR, FOUR, FOUR, FOUR, FOUR, 20])).toBeNull();
  });

  it("does nothing with no room laid out", () => {
    expect(poolKeyPad(0, [FOUR, FOUR, FOUR, FOUR, AULOS])).toBeNull();
    expect(poolKeyPad(Number.NaN, [FOUR, FOUR])).toBeNull();
  });
});

/** A row of keys laid out as the browser does it: `limit` is the most it may take, and it is no wider than its keys. */
function row(names: number[], limit: number) {
  let tight = false;
  let pad: number | null = null;
  const natural = () => width(names, KEY_PAD, KEY_GAP);
  const laid = () => Math.min(limit, tight && pad !== null ? width(names, pad, TIGHT_GAP) : natural());
  const el = {
    classList: {
      contains: () => tight, remove: () => { tight = false; }, add: () => { tight = true; },
    },
    get clientWidth() { return Math.round(laid()); },
    getBoundingClientRect: () => ({ width: laid() }),
    querySelectorAll: (q: string) => names.map((w, i) => q.endsWith(".name")
      ? { getBoundingClientRect: () => ({ width: w }) }
      : { get offsetTop() { return i > 0 && !tight && natural() > limit ? 31 : 0; } }),
  } as unknown as HTMLElement;
  vi.stubGlobal("getComputedStyle", () => ({ width: `${laid()}px` }));
  return {
    /** One pass of the observer: fitted, then drawn. */
    pass() { pad = fitPoolKeys(el); tight = pad !== null; return pad; },
    width: laid,
  };
}

describe("pool keys fitted again and again", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("leaves keys that fit as they are, whatever part of a pixel their row ends on", () => {
    for (let part = 0; part < 1; part += 0.0625) {
      const keys = row([FOUR + part, 26, FOUR], 900);
      expect([keys.pass(), keys.pass(), keys.pass()], `${part}`).toEqual([null, null, null]);
    }
  });

  it("settles at once on keys drawn in, though their row shrinks around them", () => {
    for (let part = 0; part < 1; part += 0.0625) {
      const keys = row([FOUR + part, 26, FOUR], 215);
      const pad = keys.pass()!;
      expect(pad).toBeGreaterThanOrEqual(MIN_PAD);
      expect(keys.width()).toBeLessThanOrEqual(215);
      expect([keys.pass(), keys.pass(), keys.pass()], `${part}`).toEqual([pad, pad, pad]);
    }
  });
});
