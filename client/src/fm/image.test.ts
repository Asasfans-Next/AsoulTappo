import { expect, test } from "vitest";
import { optimizeCoverUrl, framePath } from "./asfm";

test("场次封面帧按取图尺寸换成 640 或 1280 宽，其余部分不动", () => {
  const large = `/fm/api${framePath("2026-11-26_BV1Lz1Jz7EW1-0123456789")}`;
  expect(large).toBe("/fm/api/frames/2026-11-26_BV1Lz1Jz7EW1-0123456789-1280.webp");
  expect(optimizeCoverUrl(large, "cover-sm")).toBe("/fm/api/frames/2026-11-26_BV1Lz1Jz7EW1-0123456789-640.webp");
  expect(optimizeCoverUrl(large, "cover-lg")).toBe(large);
});

test("B 站封面按取图尺寸加后缀", () => {
  expect(optimizeCoverUrl("http://i0.hdslb.com/bfs/archive/a.jpg", "cover-lg")).toBe("https://i0.hdslb.com/bfs/archive/a.jpg@960w.webp");
});
