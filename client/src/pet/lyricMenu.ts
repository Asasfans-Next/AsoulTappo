// The pet's lyric bubble opened into a small player (LyricBubble.vue): a click on the line opens it upward, with the
// song and keys under the line; another click, or the mouse away for a while, closes it.
import { reactive } from "vue";

export const lyricMenu = reactive({ open: false });

/** How long the open bubble stays once the mouse has left it. */
export const LYRIC_MENU_IDLE_MS = 5000;

export interface LyricShownState {
  /** Another bubble of the pet, the guide or a ticket has the pet's head. */
  paused: boolean;
  playing: boolean;
  /** A timed line is being sung now. */
  line: boolean;
  /** The player has a song. */
  track: boolean;
}

/**
 * Whether the bubble shows: shut, while a timed line is sung; open, while there is a song at all, so a pause from its
 * own key or the gap before the next song's first line does not take it away under the mouse.
 */
export function lyricShown(s: LyricShownState, open: boolean): boolean {
  if (s.paused) return false;
  return open ? s.track : s.playing && s.line;
}
