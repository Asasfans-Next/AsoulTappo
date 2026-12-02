// The stage clip's source as its player (StageFilm.vue) gets it. The app's Windows shell serves its bundled files whole,
// with no byte ranges (Tauri's own handler; on macOS src-tauri/src/media.rs answers ranges): a clip this long then
// plays as a stream the player cannot seek in, so the loop back to the end of the intro snaps to the start or fails,
// and playback can stall partway. There the clip is read whole once and played from memory (a blob URL), which seeks
// as a file does; elsewhere it plays from its own URL. A clip read whole is shared by the players holding it and let
// go when the last of them drops it.

/** This shell serves bundled files without byte ranges. */
export const READ_WHOLE = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);

const held = new Map<string, { url: Promise<string>; users: number }>();

/** The URL the player plays `src` from: at once where it plays from its own, or once it is read whole. Each hold is
 *  matched by a `dropStageSource`. */
export function holdStageSource(src: string, whole = READ_WHOLE): string | Promise<string> {
  if (!whole || !src) return src;
  let entry = held.get(src);
  if (!entry) {
    const url = fetch(src)
      .then((response) => {
        if (!response.ok) throw new Error(`stage clip: ${response.status}`);
        return response.blob();
      })
      .then((blob) => URL.createObjectURL(blob));
    const made = { url, users: 0 };
    // A read that failed is not kept: the next hold tries again.
    url.catch(() => {
      if (held.get(src) === made) held.delete(src);
    });
    held.set(src, made);
    entry = made;
  }
  entry.users++;
  return entry.url;
}

/** Lets go of a hold on `src`; the last one frees the clip read whole. */
export function dropStageSource(src: string): void {
  const entry = held.get(src);
  if (!entry || --entry.users > 0) return;
  held.delete(src);
  void entry.url.then((url) => URL.revokeObjectURL(url), () => {});
}
