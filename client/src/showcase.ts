// What a profile's showcase holds (settings.showcase, MemberProfile.showcase): card ids, and photocards by their item ids
// (photo:<series>/<card>, sign:<series>/<card>), mixed in one row of at most MAX_SHOWCASE in the order pinned.
import { getCard, type ManifestCard } from "./manifest";
import { photoItem, type PhotoItem } from "./photocards";
import { photoName } from "./panel/photo/labels";

/** A pinned card or photocard; `id` is its entry in the showcase. */
export type ShowcaseEntry =
  | { id: string; card: ManifestCard; photo?: undefined }
  | { id: string; photo: PhotoItem; card?: undefined };

/** Whether a showcase entry names a photocard rather than a card. */
export const isPhotoEntry = (id: string): boolean => id.startsWith("photo:") || id.startsWith("sign:");

/** The entries this build knows, in order; ids of cards or photocards it lacks are left out. */
export function showcaseEntries(ids: readonly string[]): ShowcaseEntry[] {
  return ids.flatMap((id): ShowcaseEntry[] => {
    if (isPhotoEntry(id)) {
      const photo = photoItem(id);
      return photo ? [{ id, photo }] : [];
    }
    const card = getCard(id);
    return card ? [{ id, card }] : [];
  });
}

export const entryName = (e: ShowcaseEntry): string => (e.photo ? photoName(e.photo) : e.card.name);
