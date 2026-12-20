// What a reveal band shows under the 好戏开场 look (StageScene.vue): a corner of the official key visual
// (assets/reveal/). A 好戏开场 skin has its member's corner with the member beside it; any other drop has one of three
// bright corners with no one in them, at random, kept while its board is up. A big hidden card keeps its gold stage,
// a holo version prints its own art on the paper.
import balloonsScene from "../assets/reveal/circus-balloons.webp";
import beilaArt from "../assets/reveal/circus-beila.webp";
import beilaScene from "../assets/reveal/circus-beila-scene.webp";
import buntingScene from "../assets/reveal/circus-bunting.webp";
import jiaranArt from "../assets/reveal/circus-jiaran.webp";
import jiaranScene from "../assets/reveal/circus-jiaran-scene.webp";
import nailinArt from "../assets/reveal/circus-nailin.webp";
import nailinScene from "../assets/reveal/circus-nailin-scene.webp";
import starScene from "../assets/reveal/circus-star.webp";
import diana from "../assets/characters/嘉然好戏开场/stage/diana.webp";
import bella from "../assets/characters/嘉然好戏开场/stage/bella.webp";
import eileen from "../assets/characters/嘉然好戏开场/stage/eileen.webp";
import type { BoardEntry } from "./reveal-board";

export interface StagePoster {
  scene: string;
  print?: boolean;
  /** The member, for a 好戏开场 skin. */
  art?: string;
}

/** Portrait crop in the 2000 × 1125 layered poster, fitted to the ticket's 276 × 394 window. */
export interface TicketPortrait { src: string; centre: number; top: number; scale: number }
const SKINS: Record<string, { poster: StagePoster; portrait: TicketPortrait }> = {
  嘉然好戏开场: { poster: { scene: jiaranScene, art: jiaranArt }, portrait: { src: diana, centre: 1622, top: 219, scale: 0.593 } },
  乃琳好戏开场: { poster: { scene: nailinScene, art: nailinArt }, portrait: { src: eileen, centre: 1020, top: 27, scale: 0.584 } },
  贝拉好戏开场: { poster: { scene: beilaScene, art: beilaArt }, portrait: { src: bella, centre: 538, top: 169, scale: 0.545 } },
};

export function ticketPortrait(entry: BoardEntry): TicketPortrait | undefined {
  return entry.drop.new && entry.item.kind === "character" ? SKINS[entry.item.ref]?.portrait : undefined;
}
const SCENES = [buntingScene, balloonsScene, starScene];
/** The spotlight and the single-draw result of one drop show the same corner. */
const picks = new WeakMap<BoardEntry, StagePoster>();

export function stagePoster(entry: BoardEntry): StagePoster | undefined {
  if (entry.holo) return { scene: entry.art, print: true };
  if (entry.drop.rarity === "legendary") return undefined;
  const own = entry.item.kind === "character" ? SKINS[entry.item.ref] : undefined;
  if (own) return own.poster;
  let pick = picks.get(entry);
  if (!pick) {
    pick = { scene: SCENES[Math.floor(Math.random() * SCENES.length)]! };
    picks.set(entry, pick);
  }
  return pick;
}
