// The shows that have a key visual of their own, for their place in the week and their ticket. A show without one is
// drawn from its members' faces, so nothing has to be added here for a show to look right.
import { getCharacter } from "../../characters";

export interface ShowArt {
  /** The key visual, landscape. */
  wide: string;
  /** Its title lettering. */
  title?: string;
  /** What it celebrates, for its ticket: the schedule's title has it before the colon, which a ticket leaves out. */
  occasion: string;
}

/** By the Beijing date it is on and its title; the skin's folder has the pictures. */
const SHOWS = [{ date: "2026-12-26", title: /好戏开场/, skin: "嘉然好戏开场", occasion: "六周年纪念" }] as const;

export function showArt(title: string, date: string): ShowArt | null {
  const show = SHOWS.find((s) => s.date === date && s.title.test(title));
  const skin = show && getCharacter(show.skin);
  if (!show || !skin?.posterWide) return null;
  return { wide: skin.posterWide, title: skin.posterTitle?.motion?.still ?? skin.posterTitle?.src, occasion: show.occasion };
}
