// The radio making way for the app's other sounds, on the desk where it plays. While a pool's film or a card's video
// plays with its sound in the panel (audio/cardSound.ts asks through `hush`), the radio pauses and plays on once the
// last one is over, unless it was already paused or was played or paused by hand in between. While listening together
// (radio/listen.ts) it keeps playing under them at a seventh of its volume instead, so it stays in step with the room.
import { reactive, watch } from "vue";
import { setFmOutputScale } from "../fm/output-level";
import { getCurrentTrack, pause, playerState, togglePlay } from "../fm/player-store";

const DUCKED = 0.15;

export const radioFocus = reactive({
  /** Another sound has the floor. */
  hushed: false,
  /** Listening together: duck instead of pausing. */
  together: false,
  /** The panel shows the lyrics (now playing), so the desk keeps them loaded. */
  panelLyrics: false,
});

let resumeAfter = false;

/** Another sound starts (`true`) or the last one stops (`false`). */
export function setRadioHush(on: boolean): void {
  if (on === radioFocus.hushed) return;
  radioFocus.hushed = on;
  if (on) {
    if (!radioFocus.together && playerState.isPlaying) {
      pause();
      resumeAfter = true;
    }
  } else {
    if (resumeAfter && !playerState.isPlaying && getCurrentTrack()) togglePlay();
    resumeAfter = false;
  }
}

export function setPanelLyrics(open: boolean): void {
  radioFocus.panelLyrics = !!open;
}

/** The boss key hid the pet: the radio stops and does not play on by itself. */
export function radioBossHidden(): void {
  resumeAfter = false;
  if (playerState.isPlaying) pause();
}

/** Starts following the player on the desk; the returned function stops it. */
export function startRadioFocus(): () => void {
  // Played or paused by hand while hushed: that choice stands when the other sound ends.
  const stopHand = watch(() => playerState.isPlaying, (playing) => {
    if (radioFocus.hushed && playing) resumeAfter = false;
  }, { flush: "sync" });
  const stopDuck = watch(() => radioFocus.hushed && radioFocus.together, (duck) => setFmOutputScale(duck ? DUCKED : 1),
    { immediate: true });
  return () => {
    stopHand();
    stopDuck();
    setFmOutputScale(1);
  };
}
