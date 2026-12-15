// How much of the player's volume reaches the speakers: 1, or less while another sound of the app has the floor and
// the radio keeps playing under it (radio/focus.ts). The player's own volume setting is left as it is.
import { reactive } from "vue";

export const fmOutputLevel = reactive({ scale: 1 });

export function setFmOutputScale(scale: number): void {
  fmOutputLevel.scale = Math.max(0, Math.min(1, Number.isFinite(scale) ? scale : 1));
}
