// Small pictures of the photocards (card/workflow/thumbs.py), for the pages: the shop's strip and rows, the album.
// A signed card is its solo card's picture with the signature laid over it.
import { STANDALONE } from "../edition";
import type { PhotoItem } from "../photocards";

interface Sheet {
  templates: Record<string, { size: [number, number]; back: string; signer?: string }>;
  signs: Record<string, { box: [number, number, number, number] }>;
}
const pictures: Record<string, string> = STANDALONE ? {} : import.meta.glob<string>("../assets/photocards/*/thumb/*.webp",
  { eager: true, query: "?url", import: "default" });
const sheets: Record<string, Sheet> = STANDALONE ? {} : import.meta.glob<Sheet>("../assets/photocards/*/cards.json", { eager: true, import: "default" });

const at = (series: string, name: string) => pictures[`../assets/photocards/${series}/thumb/${name}.webp`];

/** The card's small picture; undefined in a build without its art. */
export const photoThumb = (item: PhotoItem): string | undefined => at(item.series, item.card);

/** The signature over a signed card's picture and where it lies on it, as CSS lengths. */
export function photoInk(item: PhotoItem): { src: string; style: Record<string, string> } | null {
  const sheet = sheets[`../assets/photocards/${item.series}/cards.json`];
  if (item.kind !== "sign" || !sheet) return null;
  const card = sheet.templates[item.card] ?? sheet.templates[item.card.replace(/-\d+$/, "")];
  const member = card?.signer ?? card?.back;
  const sign = member && sheet.signs[member];
  const src = member && at(item.series, `sign-${member}`);
  if (!card || !sign || !src) return null;
  const [w, h] = card.size;
  const [x, y, sw, sh] = sign.box;
  const part = (v: number, of: number) => `${(v / of) * 100}%`;
  return { src, style: { left: part(x, w), top: part(y, h), width: part(sw, w), height: part(sh, h) } };
}
