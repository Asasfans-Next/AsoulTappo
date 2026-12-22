import { afterEach, expect, it, vi } from "vitest";
import { nextFrame, rise } from "./motion";

afterEach(() => vi.unstubAllGlobals());

it("measures the visible grid before starting any page animations", () => {
  const calls: string[] = [];
  const rows = [-20, 0, 20, 40, 60].map((top) => ({
    getBoundingClientRect() {
      calls.push(`read ${top}`);
      return { top, bottom: top + 10 };
    },
    animate() { calls.push(`animate ${top}`); },
  }));
  rise({
    getBoundingClientRect: () => ({ top: 0, bottom: 30 }),
    querySelectorAll: () => rows,
  } as unknown as Element);
  expect(calls).toEqual(["read -20", "read 0", "read 20", "read 40", "animate 0", "animate 20"]);
});

it("settles a frame on close, even when the hidden window never paints", async () => {
  const schedule = vi.fn(() => 12);
  const cancel = vi.fn();
  vi.stubGlobal("requestAnimationFrame", schedule);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const panel = new AbortController();
  const waiting = nextFrame(panel.signal);
  panel.abort();
  await waiting;
  expect(cancel).toHaveBeenCalledWith(12);
  await nextFrame(panel.signal);
  expect(schedule).toHaveBeenCalledTimes(1);
});

it("removes the abort listener when a panel frame paints normally", async () => {
  let paint!: FrameRequestCallback;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { paint = cb; return 42; });
  const cancel = vi.fn();
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const panel = new AbortController();
  const frame = nextFrame(panel.signal);
  paint(42);
  await frame;
  panel.abort();
  expect(cancel).not.toHaveBeenCalled();
});
