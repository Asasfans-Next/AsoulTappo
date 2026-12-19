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
import type { BoardEntry } from "./reveal-board";

export interface StagePoster {
  scene: string;
  print?: boolean;
  /** The member, for a 好戏开场 skin. */
  art?: string;
}

const SKINS: Record<string, StagePoster> = {
  嘉然好戏开场: { scene: jiaranScene, art: jiaranArt },
  乃琳好戏开场: { scene: nailinScene, art: nailinArt },
  贝拉好戏开场: { scene: beilaScene, art: beilaArt },
};
const SCENES = [buntingScene, balloonsScene, starScene];
/** The spotlight and the single-draw result of one drop show the same corner. */
const picks = new WeakMap<BoardEntry, StagePoster>();

export function stagePoster(entry: BoardEntry): StagePoster | undefined {
  if (entry.holo) return { scene: entry.art, print: true };
  if (entry.drop.rarity === "legendary") return undefined;
  const own = entry.item.kind === "character" ? SKINS[entry.item.ref] : undefined;
  if (own) return own;
  let pick = picks.get(entry);
  if (!pick) {
    pick = { scene: SCENES[Math.floor(Math.random() * SCENES.length)]! };
    picks.set(entry, pick);
  }
  return pick;
}
