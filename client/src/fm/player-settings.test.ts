import { expect, test } from "vitest";
import { DEFAULT_SETTINGS, parseSettings } from "./settings-store";

test("设置为空或不是对象时全部用默认值", () => {
  expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
  expect(parseSettings("lyrics")).toEqual(DEFAULT_SETTINGS);
  expect(DEFAULT_SETTINGS.sourcePreference).toBe("lyrics");
});

test("逐项校验：不合法的项回到默认值，合法的项保留", () => {
  const parsed = parseSettings({
    sourcePreference: "live",
    queueEnd: "forever",
    lyricsSize: "xl",
    lyricsAlign: 3,
    rowDensity: "comfortable",
    rowClick: "triple",
    floatingEnabled: "yes",
    floatingOpacity: 5,
    floatingPosition: { x: 1.4, y: -2 },
  });
  expect(parsed.sourcePreference).toBe("live");
  expect(parsed.queueEnd).toBe(DEFAULT_SETTINGS.queueEnd);
  expect(parsed.lyricsSize).toBe("xl");
  expect(parsed.lyricsAlign).toBe(DEFAULT_SETTINGS.lyricsAlign);
  expect(parsed.rowDensity).toBe("comfortable");
  expect(parsed.rowClick).toBe(DEFAULT_SETTINGS.rowClick);
  expect(parsed.floatingEnabled).toBe(true);
  expect(parsed.floatingOpacity).toBe(1);
  expect(parsed.floatingPosition).toEqual({ x: 1, y: 0 });
  expect(parseSettings({ floatingPosition: { x: "a", y: 0 } }).floatingPosition).toBeNull();
});
