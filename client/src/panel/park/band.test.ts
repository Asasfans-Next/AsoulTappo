import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
});

async function load() {
  const { ui } = await import("../../stores/ui");
  const { openRedeem, parkTab, redeemFocus } = await import("./band");
  ui.page = "emotes";
  ui.panelOpen = false;
  parkTab.value = "race";
  return { ui, openRedeem, parkTab, redeemFocus };
}

describe("the way to the redeem field", () => {
  it("opens the park on the coins and asks for the field", async () => {
    const { ui, openRedeem, parkTab, redeemFocus } = await load();
    openRedeem();
    expect(ui.page).toBe("park");
    expect(ui.panelOpen).toBe(true);
    expect(parkTab.value).toBe("coin");
    expect(redeemFocus.value).toBe(true);
  });

  it("keeps the ask when the park is on the coins already", async () => {
    const { ui, openRedeem, parkTab, redeemFocus } = await load();
    ui.page = "park";
    parkTab.value = "coin";
    openRedeem();
    expect(redeemFocus.value).toBe(true);
  });

  it("drops the ask once the player turns to another park page", async () => {
    const { openRedeem, parkTab, redeemFocus } = await load();
    openRedeem();
    parkTab.value = "scratch";
    expect(redeemFocus.value).toBe(false);
    parkTab.value = "coin";
    expect(redeemFocus.value).toBe(false);
  });

  it("drops the ask once the player leaves the park", async () => {
    const { ui, openRedeem, redeemFocus } = await load();
    openRedeem();
    ui.page = "dex";
    expect(redeemFocus.value).toBe(false);
  });
});
