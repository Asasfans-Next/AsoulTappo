import { expect, it } from "vitest";
import { manifest } from "./manifest";
import { entryName, isPhotoEntry, showcaseEntries } from "./showcase";

const card = manifest.cards[0]!;

it("reads card ids and both kinds of photocard ids mixed, in the order pinned", () => {
  const ids = ["photo:asoul2026/group-1", card.id, "sign:asoul2026/diana-1", "photo:asoul2026/bella-1"];
  const entries = showcaseEntries(ids);
  expect(entries.map((e) => e.id)).toEqual(ids);
  expect(entries[0]).toMatchObject({ photo: { kind: "group", series: "asoul2026", card: "group-1" } });
  expect(entries[1]).toMatchObject({ card: { id: card.id } });
  expect(entries[1]!.photo).toBeUndefined();
  expect(entries[2]).toMatchObject({ photo: { kind: "sign", card: "diana-1" } });
  expect(entries[3]).toMatchObject({ photo: { kind: "solo", card: "bella-1" } });
  expect(entryName(entries[1]!)).toBe(card.name);
  expect(entryName(entries[2]!)).toBe("嘉然 01 签名");
});

it("leaves out what this build does not know: unknown cards, series and cards of a series", () => {
  const entries = showcaseEntries(["nope", "photo:nope/diana-1", "photo:asoul2026/nope", "sign:asoul2026/group-1", card.id]);
  expect(entries.map((e) => e.id)).toEqual([card.id]);
});

it("tells photocard entries from card ids by their prefix", () => {
  expect(isPhotoEntry("photo:asoul2026/diana-1")).toBe(true);
  expect(isPhotoEntry("sign:asoul2026/diana-1")).toBe(true);
  expect(isPhotoEntry(card.id)).toBe(false);
  expect(isPhotoEntry("card:photo")).toBe(false);
});
