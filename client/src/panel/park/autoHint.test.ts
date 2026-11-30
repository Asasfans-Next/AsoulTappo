import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { AUTO_HINT_MS, useAutoHint } from "./autoHint";

describe("useAutoHint", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const waiting = ref(true);
    const cleared = ref(0);
    const show = vi.fn();
    const scope = effectScope();
    scope.run(() => useAutoHint(() => waiting.value, () => cleared.value, show));
    return { waiting, cleared, show, scope };
  }

  it("shows a pair once the board has waited", () => {
    const { show } = setup();
    vi.advanceTimersByTime(AUTO_HINT_MS - 1);
    expect(show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("starts the wait over when a pair is taken", async () => {
    const { cleared, show } = setup();
    vi.advanceTimersByTime(AUTO_HINT_MS - 1000);
    cleared.value++;
    await nextTick();
    vi.advanceTimersByTime(AUTO_HINT_MS - 1);
    expect(show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("waits only while the board takes presses, and from the start when it comes back", async () => {
    const { waiting, show } = setup();
    vi.advanceTimersByTime(AUTO_HINT_MS - 1000);
    waiting.value = false;
    await nextTick();
    vi.advanceTimersByTime(AUTO_HINT_MS * 2);
    expect(show).not.toHaveBeenCalled();
    waiting.value = true;
    await nextTick();
    vi.advanceTimersByTime(AUTO_HINT_MS - 1);
    expect(show).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("stops with its scope", () => {
    const { show, scope } = setup();
    scope.stop();
    vi.advanceTimersByTime(AUTO_HINT_MS * 2);
    expect(show).not.toHaveBeenCalled();
  });
});
