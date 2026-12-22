// On macOS each tiny AVFoundation range on tauri:// goes through the app. Read a bundled clip once
// and let WebKit seek in the blob. Windows also needs this for stage films whose intro is skipped.
import { ref, watch } from "vue";
import { isLocalUrl, localFetch } from "./edition";

export interface VideoSource {
  url: string | Promise<string>;
  release(): void;
}

const held = new Map<string, { url: Promise<string>; users: number }>();

export function holdVideoSource(src: string, whole = globalThis.location?.protocol === "tauri:" && isLocalUrl(src)): VideoSource {
  if (!whole || !src) return { url: src, release() {} };
  let entry = held.get(src);
  if (!entry) {
    const url = localFetch(src)
      .then((response) => {
        if (!response.ok) throw new Error(`video: ${response.status}`);
        return response.blob();
      })
      .then((blob) => URL.createObjectURL(blob));
    const made = { url, users: 0 };
    url.catch(() => {
      if (held.get(src) === made) held.delete(src);
    });
    held.set(src, made);
    entry = made;
  }
  entry.users++;
  const own = entry;
  return {
    url: own.url,
    release() {
      if (--own.users) return;
      if (held.get(src) === own) held.delete(src);
      void own.url.then((url) => URL.revokeObjectURL(url), () => {});
    },
  };
}

export function holdStageSource(src: string): VideoSource {
  const windows = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);
  return holdVideoSource(src, windows ? true : undefined);
}

/** A card or plate can leave the screen before its file arrives. */
export function loadVideoSource(src: string, ready: (url: string) => void): () => void {
  const source = holdVideoSource(src);
  let live = true;
  if (typeof source.url === "string") ready(source.url);
  else void source.url.then((url) => { if (live) ready(url); }, () => { if (live) ready(src); });
  return () => {
    live = false;
    source.release();
  };
}

export function useVideoSource(src: () => string) {
  const url = ref("");
  watch(src, (file, _, cleanup) => {
    url.value = "";
    if (file) cleanup(loadVideoSource(file, (ready) => { url.value = ready; }));
  }, { immediate: true });
  return url;
}

const warmed = new Set<string>();
/**
 * Asks for the first byte of a bundled video ahead of its playback. On macOS the app unpacks the whole
 * video for that (src-tauri/src/media.rs), so the player that follows starts without the wait.
 * Other platforms answer a range with the whole file and are left alone.
 */
export function warmVideo(url: string): void {
  if (!url || location.protocol !== "tauri:" || held.has(url) || warmed.has(url)) return;
  warmed.add(url);
  // The app keeps only a few videos; let a later hover warm this one again.
  setTimeout(() => warmed.delete(url), 30_000);
  void localFetch(url, { headers: { Range: "bytes=0-0" } }).catch(() => {});
}
