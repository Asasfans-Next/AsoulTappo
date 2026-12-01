import { afterEach, expect, it, vi } from "vitest";
import { decoded } from "./sfx";

afterEach(() => vi.unstubAllGlobals());

it("returns null without fetching a missing recording", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(decoded({} as AudioContext, "missing-recording")).resolves.toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("drops a failed request and shares the next decode between callers", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(new ArrayBuffer(4)));
  vi.stubGlobal("fetch", fetch);
  const buffer = {} as AudioBuffer;
  const decodeAudioData = vi.fn().mockResolvedValue(buffer);
  const ac = { decodeAudioData } as unknown as AudioContext;

  await expect(decoded(ac, "flip-1")).resolves.toBeNull();
  expect(decodeAudioData).not.toHaveBeenCalled();
  const retry = decoded(ac, "flip-1");
  expect(decoded(ac, "flip-1")).toBe(retry);
  await expect(retry).resolves.toBe(buffer);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(decodeAudioData).toHaveBeenCalledTimes(1);
});
