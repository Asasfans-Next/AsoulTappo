// What the pages call a photocard.
import { isWidePhoto, type PhotoItem, type PhotoItemKind } from "../../photocards";
import type { OwnFilter } from "../../cards";

export const PHOTO_KINDS: readonly PhotoItemKind[] = ["solo", "duo", "group", "sign"];
export const PHOTO_KIND_LABEL: Record<PhotoItemKind, string> = { solo: "单人", duo: "双人", group: "团体", sign: "签名" };

/** The card's number within those of the same members. */
export const photoNo = (item: PhotoItem) => (/\d+$/.exec(item.card)?.[0] ?? "").padStart(2, "0");
/** Who is on it. */
export const photoWho = (item: PhotoItem) =>
  (item.hidden ? "隐藏团卡" : item.kind === "group" ? "A-SOUL" : item.characters.join(" × "));
export const photoName = (item: PhotoItem) =>
  `${photoWho(item)} ${photoNo(item)}${item.kind === "sign" ? " 签名" : ""}`;

/** The album's filter: a kind of card and what the save holds, both at once. */
export interface PhotoFilter {
  kind: "all" | PhotoItemKind;
  own: OwnFilter;
}
export const PHOTO_KIND_CHIPS: readonly { id: PhotoItemKind; label: string }[] =
  PHOTO_KINDS.map((id) => ({ id, label: PHOTO_KIND_LABEL[id] }));
/** The filter another page asks for (`photo:<kind>` in ui.dexFilter, a kind or owned or missing). */
export function photoFilterOf(id: string): PhotoFilter {
  if ((PHOTO_KINDS as readonly string[]).includes(id)) return { kind: id as PhotoItemKind, own: "all" };
  if (id === "owned" || id === "missing") return { kind: "all", own: id };
  return { kind: "all", own: "all" };
}
export const filterPhotos = (items: readonly PhotoItem[], filter: PhotoFilter, owned: ReadonlySet<string>): PhotoItem[] =>
  items.filter((i) => (filter.kind === "all" || i.kind === filter.kind)
    && (filter.own === "all" || owned.has(i.id) === (filter.own === "owned")));

export interface AlbumSection { key: string; label: string; member: string; wide: boolean; items: PhotoItem[] }
/** The album's shelves: one a member, her cards and then the signed ones; then the duos, then the group. */
export function albumSections(items: readonly PhotoItem[]): AlbumSection[] {
  const out = new Map<string, AlbumSection>();
  for (const item of items) {
    const multi = item.kind === "duo" || item.kind === "group";
    const wide = isWidePhoto(item);
    const member = multi ? "" : item.characters[0] ?? "";
    const key = multi ? item.kind : member;
    let s = out.get(key);
    if (!s) out.set(key, s = { key, label: multi ? PHOTO_KIND_LABEL[item.kind] : member, member, wide, items: [] });
    s.items.push(item);
  }
  const rank = (s: AlbumSection) => (s.key === "group" ? 2 : s.key === "duo" ? 1 : 0);
  return [...out.values()].sort((a, b) => rank(a) - rank(b));
}
