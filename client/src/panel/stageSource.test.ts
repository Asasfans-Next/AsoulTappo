import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dropStageSource, holdStageSource } from "./stageSource";

let made = 0;
const revoked: string[] = [];
beforeEach(() => {
  made = 0;
  revoked.length = 0;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob([new Uint8Array(8)], { type: "video/mp4" }))));
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:clip-${++made}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("plays the clip from its own URL where the shell serves byte ranges", async () => {
  expect(holdStageSource("/assets/stage.mp4", false)).toBe("/assets/stage.mp4");
  dropStageSource("/assets/stage.mp4");
  expect(fetch).not.toHaveBeenCalled();
  expect(revoked).toEqual([]);
});

it("reads the clip whole once for the players holding it, and frees it when the last lets go", async () => {
  const first = holdStageSource("/assets/stage.mp4", true);
  const second = holdStageSource("/assets/stage.mp4", true);
  expect(await first).toBe("blob:clip-1");
  expect(await second).toBe("blob:clip-1");
  expect(fetch).toHaveBeenCalledTimes(1);
  dropStageSource("/assets/stage.mp4");
  await Promise.resolve();
  expect(revoked).toEqual([]);
  dropStageSource("/assets/stage.mp4");
  await vi.waitFor(() => expect(revoked).toEqual(["blob:clip-1"]));
  // The next player reads it again.
  expect(await holdStageSource("/assets/stage.mp4", true)).toBe("blob:clip-2");
  dropStageSource("/assets/stage.mp4");
});

it("does not keep a read that failed", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(holdStageSource("/assets/gone.mp4", true)).rejects.toThrow("404");
  dropStageSource("/assets/gone.mp4");
  expect(await holdStageSource("/assets/gone.mp4", true)).toBe("blob:clip-1");
  dropStageSource("/assets/gone.mp4");
});
