// How much of the player's volume reaches the speakers: 1, or less while another sound of the app has the floor and
// the radio keeps playing under it (radio/focus.ts). The player's own volume setting is left as it is.
import { reactive } from "vue";

export const fmOutputLevel = reactive({ scale: 1 });

export function setFmOutputScale(scale: number): void {
  fmOutputLevel.scale = Math.max(0, Math.min(1, Number.isFinite(scale) ? scale : 1));
}

/**
 * Listening together (radio/listen.ts): a song that ends stops there, waiting for the room's next one, instead of going
 * on in the own queue. `ended` is set when one did.
 */
export const fmEndHold = reactive({ on: false, ended: false });
