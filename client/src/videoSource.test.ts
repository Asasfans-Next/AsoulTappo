import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { holdStageSource, holdVideoSource, loadVideoSource, useVideoSource, warmVideo } from "./videoSource";

let made = 0;
const revoked: string[] = [];
const src = "/assets/stage.mp4";
beforeEach(() => {
  made = 0;
  revoked.length = 0;
  vi.stubGlobal("location", new URL("tauri://localhost/index.html?window=panel"));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob([new Uint8Array(8)], { type: "video/mp4" }))));
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:clip-${++made}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("leaves remote and browser video URLs alone and reads Windows stage clips whole", async () => {
  const remote = "https://cdn.example/film.mp4";
  expect(holdVideoSource(remote).url).toBe(remote);
  vi.stubGlobal("location", new URL("http://localhost:1420/"));
  expect(holdVideoSource(src).url).toBe(src);
  expect(fetch).not.toHaveBeenCalled();
  vi.stubGlobal("navigator", { userAgent: "Windows" });
  const stage = holdStageSource(src);
  expect(await stage.url).toBe("blob:clip-1");
  stage.release();
  await Promise.resolve();
  expect(revoked).toEqual(["blob:clip-1"]);
});

it("shares one local read across WebKit players and frees the clip when the last one leaves", async () => {
  const first = holdStageSource(src);
  warmVideo(src);
  const second = holdVideoSource(src);
  expect(await first.url).toBe("blob:clip-1");
  expect(await second.url).toBe("blob:clip-1");
  expect(fetch).toHaveBeenCalledExactlyOnceWith(src, undefined);
  first.release();
  await Promise.resolve();
  expect(revoked).toEqual([]);
  second.release();
  await Promise.resolve();
  expect(revoked).toEqual(["blob:clip-1"]);
});

it("a failed read can retry while the original player is still mounted", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }));
  const failed = holdStageSource(src);
  await expect(failed.url).rejects.toThrow("video: 404");
  const retry = holdStageSource(src);
  failed.release();
  expect(await retry.url).toBe("blob:clip-1");
  expect(revoked).toEqual([]);
  retry.release();
});

it("never starts an offscreen video whose bytes arrive late", async () => {
  const ready = vi.fn();
  const leave = loadVideoSource(src, ready);
  leave();
  await vi.waitFor(() => expect(revoked).toEqual(["blob:clip-1"]));
  expect(ready).not.toHaveBeenCalled();
});

it("switching cards discards a late result and unmounting releases the visible one", async () => {
  let finish!: (response: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const card = ref(src);
  const scope = effectScope();
  const url = scope.run(() => useVideoSource(() => card.value))!;
  card.value = "/assets/next.mp4";
  await nextTick();
  await vi.waitFor(() => expect(url.value).toBe("blob:clip-1"));
  finish(new Response("late"));
  await vi.waitFor(() => expect(revoked).toEqual(["blob:clip-2"]));
  expect(url.value).toBe("blob:clip-1");
  scope.stop();
  await Promise.resolve();
  expect(revoked).toEqual(["blob:clip-2", "blob:clip-1"]);
});
