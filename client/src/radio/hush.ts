// The panel's side of the radio making way (radio/focus.ts): a video that plays with its sound holds the radio quiet
// from the moment it is heard until it is paused, muted, ended or taken away.
import { STANDALONE } from "../edition";
import { fm } from "./remote";

let holds = 0;
const held = new WeakMap<HTMLMediaElement, () => void>();
const followed = new WeakSet<HTMLMediaElement>();

function hold(): () => void {
  if (holds++ === 0) void fm("hush", true).catch(() => {});
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--holds === 0) void fm("hush", false).catch(() => {});
  };
}

/** Keeps the radio quiet whenever [media] is audible. Once per element; it follows the element from then on. */
export function hushRadioFor(media: HTMLMediaElement): void {
  // Stand-ins for a media element (tests) that cannot be followed are left alone.
  if (STANDALONE || typeof media.addEventListener !== "function" || followed.has(media)) return;
  followed.add(media);
  const sync = () => {
    const audible = !media.paused && !media.ended && !media.muted && media.volume > 0;
    const release = held.get(media);
    if (audible && !release) held.set(media, hold());
    else if (!audible && release) {
      release();
      held.delete(media);
    }
  };
  for (const type of ["playing", "pause", "ended", "emptied", "volumechange"]) media.addEventListener(type, sync);
  sync();
}
