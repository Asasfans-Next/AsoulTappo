// A pet's paws drawn straight onto its layers, without a render: another member's pet from the room's updates, the
// own pet from the input hook. What it sets is what PetView's template sets for the same pose given as props.
import { PET_BASE } from "../characters";

export interface PawPose { dx: number; dy: number; keyDown: boolean; left: boolean; right: boolean }

/**
 * The paw layers of the pet drawn in [el] at [scale]; the returned function puts them in a pose, the keyboard paw down
 * while [pressed]. The layers are looked up once: bind again when the pet is drawn anew.
 */
export function pawPainter(el: HTMLElement, scale: number, preview = false): (pose: PawPose, pressed: boolean) => void {
  const mouse = [...el.querySelectorAll<HTMLElement>(".mouse")];
  const keyboard = el.querySelector<HTMLElement>(".kb");
  const left = el.querySelector<HTMLElement>(".click-left");
  const right = el.querySelector<HTMLElement>(".click-right");
  let last: { x: number; y: number; slot: number; pressed: boolean; left: boolean; right: boolean } | undefined;
  return (pose, pressed) => {
    let x = pose.dx * scale, y = pose.dy * scale;
    if (preview) {
      // Sample the backpack's second view of the mouse at 60 Hz. Draw button edges and the
      // first and last movement immediately. Round away the subpixel tail as it settles.
      x = Math.round(x * 2) / 2;
      y = Math.round(y * 2) / 2;
      const slot = Math.floor(performance.now() * 60 / 1000);
      if (last && pressed === last.pressed && pose.left === last.left && pose.right === last.right) {
        if (x === last.x && y === last.y) return;
        if (slot === last.slot && (x || y) && (last.x || last.y)) return;
      }
      last = { x, y, slot, pressed, left: pose.left, right: pose.right };
    }
    const at = `translate(${x}px, ${y}px)`;
    for (const layer of mouse) layer.style.transform = at;
    if (keyboard) {
      keyboard.style.transform = `translateY(${(pressed ? PET_BASE.keyboard.pressOffset : 0) * scale}px)`;
      // The quick way down, the springy way back up (.kb.down in PetView).
      keyboard.classList.toggle("down", pressed);
    }
    // Not drawn at all while the button is up: a masked layer that travels with the mouse costs a frame each step.
    if (left) left.style.display = pose.left ? "block" : "none";
    if (right) right.style.display = pose.right ? "block" : "none";
  };
}
