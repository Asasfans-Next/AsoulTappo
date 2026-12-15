// Card videos play with their own sound when settings.cardAudio is on, at settings.volume.
import type { Directive } from "vue";
import { settings } from "../stores/settings";
import { hushRadioFor } from "../radio/hush";
import { boost, fadeBoost } from "./sfx";

/**
 * Starts [video] audible if the setting allows it. A webview that refuses audible playback without a
 * fresh click gets the video muted instead, and [onMuted] reports that so a sound toggle can follow.
 * [routed] is set for a video that plays through the shared output, which applies the volume itself.
 */
export function playCardVideo(video: HTMLVideoElement, onMuted?: () => void, routed = false): void {
  // While it is heard, the radio makes way.
  hushRadioFor(video);
  video.muted = !settings.cardAudio;
  if (!routed) video.volume = settings.volume;
  video.play().catch((error: unknown) => {
    // Only a refusal to play audibly is answered with sound off; a play cut short by a pause or a new source
    // (AbortError) was stopped on purpose and stays stopped.
    if (video.muted || (error as { name?: string } | null)?.name !== "NotAllowedError") return;
    video.muted = true;
    onMuted?.();
    void video.play().catch(() => {});
  });
}

const cleanups = new WeakMap<HTMLVideoElement, () => void>();

/** How a card video's sound plays: `gain` times its full volume, coming up over `fadeIn` ms, and going out over `out` ms
 *  once that is set. */
export interface CardSound {
  gain?: number;
  fadeIn?: number;
  out?: number;
}
const soundOf = (value: number | CardSound | null | undefined): CardSound => (typeof value === "number" ? { gain: value } : value ?? {});

/** `v-card-sound` on a card `<video>` without `autoplay`/`muted`; a gain above 1 plays it louder. */
export const vCardSound: Directive<HTMLVideoElement, number | CardSound | undefined> = {
  mounted: (video, binding) => {
    const { gain = 1, fadeIn = 0 } = soundOf(binding.value);
    const disconnect = gain !== 1 || fadeIn > 0 ? boost(video, gain, fadeIn) : null;
    if (disconnect) cleanups.set(video, disconnect);
    playCardVideo(video, undefined, !!disconnect);
  },
  updated: (video, binding) => {
    const out = soundOf(binding.value).out ?? 0;
    if (out > 0 && !(soundOf(binding.oldValue).out ?? 0) && !fadeBoost(video, 0, out)) video.muted = true;
  },
  beforeUnmount: (video) => {
    cleanups.get(video)?.();
    cleanups.delete(video);
  },
};
