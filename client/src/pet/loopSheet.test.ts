import { createSSRApp, effectScope, nextTick, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";
import { characters } from "../characters";
import { LOOP_GAP, loopGrid, loopImgStyle, loopKeyframes, useSheetLoop } from "./loopSheet";
import PetView from "./PetView.vue";

describe("2D sprite-sheet form loops", () => {
  it.each(["嘉然然龙", "乃琳法师", "贝拉炎头队长"])("packs %s into a compact multi-row grid well within untiled GPU limits", (name) => {
    const loop = characters[name]!.form!.loop!;
    expect(loop.cols).toBeGreaterThan(1);
    expect(loop.cols!).toBeLessThan(loop.frames);
    expect(loop.cell).toHaveLength(2);
    const { cols, rows } = loopGrid(loop);
    expect(rows).toBeGreaterThan(1);
    expect(cols * rows).toBeGreaterThanOrEqual(loop.frames);
    const [cw, ch] = loop.cell!;
    expect(cols * (cw + LOOP_GAP)).toBeLessThanOrEqual(4096);
    expect(rows * (ch + LOOP_GAP)).toBeLessThanOrEqual(4096);
  });

  it("sizes the sheet image and steps every frame by exact cell strides before wrapping to frame 0", () => {
    const loop = characters["嘉然然龙"]!.form!.loop!;
    const [cw, ch] = loop.cell!;
    const { cols, rows } = loopGrid(loop);
    const style = loopImgStyle(loop)!;
    // One cell stride in percentage of the sheet image equals one full window width/height of .loop.
    const imgW = parseFloat(style.width) / 100;
    const imgH = parseFloat(style.height) / 100;
    expect(imgW / cols).toBeCloseTo((cw + LOOP_GAP) / cw, 8);
    expect(imgH / rows).toBeCloseTo((ch + LOOP_GAP) / ch, 8);

    const frames = loopKeyframes(loop);
    expect(frames).toHaveLength(loop.frames + 1);
    expect(frames[0]).toMatchObject({ offset: 0, transform: "translate(0%, 0%)", easing: "steps(1, end)" });
    // Last real frame (index 18 -> col 3, row 3 of 5x4), never landing on the unused 20th cell.
    expect(frames[18]).toMatchObject({
      offset: 18 / 19,
      transform: `translate(${-(3 / 5) * 100}%, ${-(3 / 4) * 100}%)`,
      easing: "steps(1, end)",
    });
    expect(frames[19]).toEqual({ offset: 1, transform: "translate(0%, 0%)" });
  });

  it("starts and cancels an infinite compositor animation compatible with idle pause/resume", async () => {
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel } as unknown as Animation));
    const el = ref({ animate } as unknown as HTMLElement);
    const active = ref(true);
    const loop = characters["嘉然然龙"]!.form!.loop!;

    const scope = effectScope();
    scope.run(() => {
      useSheetLoop(el, () => loop, () => active.value);
    });
    await nextTick();
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledWith(loopKeyframes(loop), {
      duration: loop.frames * loop.ms,
      iterations: Infinity,
    });

    active.value = false;
    await nextTick();
    expect(cancel).toHaveBeenCalledTimes(1);
    scope.stop();
  });

  it("keeps integer pet box dimensions even at odd-tenth and fractional panel scales", async () => {
    for (const scale of [0.46, 0.5, 0.82, 0.9, 1.1, 1.42, 1.5]) {
      const html = await renderToString(createSSRApp(PetView, { character: "嘉然", scale }));
      const m = /class="pet[^"]*" style="width:(\d+)px;height:(\d+)px;"/.exec(html);
      expect(m).not.toBeNull();
    }
  });
});
