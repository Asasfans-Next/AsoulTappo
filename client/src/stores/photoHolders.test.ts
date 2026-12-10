import { beforeEach, expect, it, vi } from "vitest";
import { photoItem, type PhotoItem } from "../photocards";

const load = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
vi.mock("./player", () => ({ loadPhotoHolders: load }));

const {
  FRESH_MS, holderShare, photoHolders, readHolders, refreshPhotoHolders, resetPhotoHolders, shareFigure, shareLine, sharePercent,
} = await import("./photoHolders");
const { settings } = await import("./settings");

const item = (id: string) => photoItem(id) as PhotoItem;
const COUNT = {
  at: 1764800000,
  series: { asoul2026: { collectors: 200, cards: { "diana-1": 24, "group-1": 1, "bella-1": 0 }, signed: { "diana-1": 3 } } },
};

beforeEach(() => {
  resetPhotoHolders();
  load.mockReset();
  settings.serverUrl = "http://127.0.0.1:8094";
});

it("writes a share as a rounded percent, under 1% above nobody, and nobody", () => {
  expect(shareLine(0)).toBe("收藏这一期的人里还没人拥有");
  expect(shareFigure(0)).toBe("0%");
  expect(shareLine(0.0001)).toBe("收藏这一期的人里不到 1% 拥有");
  expect(shareFigure(0.0001)).toBe("<1%");
  expect(shareLine(0.00999)).toBe("收藏这一期的人里不到 1% 拥有");
  expect(shareFigure(0.01)).toBe("1%");
  expect(shareLine(0.01)).toBe("收藏这一期的人里 1% 拥有");
  expect(shareFigure(0.124)).toBe("12%");
  expect(shareFigure(0.125)).toBe("13%");
  expect(shareLine(0.12)).toBe("收藏这一期的人里 12% 拥有");
  expect(shareFigure(0.996)).toBe("100%");
  expect(shareFigure(1)).toBe("100%");
  expect(sharePercent(0.0049)).toMatchObject({ kind: "few" });
});

it("takes the signed count for a signed card and the card's for the others, out of the series' collectors", () => {
  expect(holderShare(COUNT, item("photo:asoul2026/diana-1"))).toBe(0.12);
  expect(holderShare(COUNT, item("sign:asoul2026/diana-1"))).toBe(0.015);
  expect(holderShare(COUNT, item("photo:asoul2026/group-1"))).toBe(0.005);
  expect(holderShare(COUNT, item("photo:asoul2026/bella-1"))).toBe(0);
  // Left out of the count: nobody holds it.
  expect(holderShare(COUNT, item("photo:asoul2026/eileen-1"))).toBe(0);
  expect(holderShare(COUNT, item("sign:asoul2026/bella-1"))).toBe(0);
  // No count, or none for its series: no share.
  expect(holderShare(null, item("photo:asoul2026/diana-1"))).toBeNull();
  expect(holderShare({ at: 1, series: {} }, item("photo:asoul2026/diana-1"))).toBeNull();
  // A series nobody collects yet.
  expect(holderShare({ at: 1, series: { asoul2026: { collectors: 0, cards: {}, signed: {} } } }, item("photo:asoul2026/diana-1"))).toBe(0);
});

it("reads only a count shaped as the server sends it", () => {
  expect(readHolders(COUNT)).toBe(COUNT);
  expect(readHolders(null)).toBeNull();
  expect(readHolders({ detail: { code: "not_found" } })).toBeNull();
  expect(readHolders({ at: 1, series: { s: { collectors: "x", cards: {} } } })).toBeNull();
  expect(readHolders({ at: 1, series: { s: { collectors: 2, cards: { a: -1 } } } })).toBeNull();
});

it("asks once within five minutes, and again after", async () => {
  load.mockResolvedValue(COUNT);
  await refreshPhotoHolders(1000);
  expect(photoHolders.value).toEqual(COUNT);
  await refreshPhotoHolders(1000 + FRESH_MS - 1);
  expect(load).toHaveBeenCalledTimes(1);
  await refreshPhotoHolders(1000 + FRESH_MS);
  expect(load).toHaveBeenCalledTimes(2);
});

it("shows no shares when the request fails or the server is from before the count", async () => {
  load.mockResolvedValueOnce(COUNT);
  await refreshPhotoHolders(0);
  expect(photoHolders.value).not.toBeNull();
  // loadPhotoHolders answers null for a 404 or no answer at all.
  load.mockResolvedValueOnce(null);
  await refreshPhotoHolders(FRESH_MS);
  expect(photoHolders.value).toBeNull();
  expect(holderShare(photoHolders.value, item("photo:asoul2026/diana-1"))).toBeNull();
});

it("forgets the count of another server", async () => {
  load.mockResolvedValueOnce(COUNT);
  await refreshPhotoHolders(0);
  let settle!: (v: unknown) => void;
  load.mockReturnValueOnce(new Promise((r) => { settle = r; }));
  settings.serverUrl = "http://127.0.0.1:8095";
  const asking = refreshPhotoHolders(1);
  expect(photoHolders.value).toBeNull();
  settle(COUNT);
  await asking;
  expect(photoHolders.value).toEqual(COUNT);
});
