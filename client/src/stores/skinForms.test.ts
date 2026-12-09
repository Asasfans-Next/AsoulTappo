import { beforeEach, describe, expect, it } from "vitest";
import { loadSettings, settings } from "./settings";
import { setSkinForm, skinFormPin } from "./skinForms";

const store = (v: unknown) => ({ getItem: () => JSON.stringify(v) });

describe("skin forms", () => {
  beforeEach(() => { settings.skinForms = {}; });

  it("leave a skin to typing until one of its forms is held", () => {
    expect(skinFormPin("嘉然然龙")).toBeNull();
    setSkinForm("嘉然然龙", true);
    expect(skinFormPin("嘉然然龙")).toBe(true);
    setSkinForm("嘉然然龙", false);
    expect(skinFormPin("嘉然然龙")).toBe(false);
  });

  it("let typing decide again on the default", () => {
    setSkinForm("嘉然然龙", false);
    setSkinForm("嘉然然龙", null);
    expect(skinFormPin("嘉然然龙")).toBeNull();
    expect(settings.skinForms).toEqual({});
  });

  it("keep each skin's form apart", () => {
    setSkinForm("嘉然然龙", true);
    setSkinForm("乃琳法师", false);
    setSkinForm("嘉然然龙", null);
    expect(settings.skinForms).toEqual({ 乃琳法师: false });
  });

  it("load only boolean forms under short names", () => {
    expect(loadSettings(store(null)).skinForms).toEqual({});
    expect(loadSettings(store({ skinForms: { 嘉然然龙: true, 乃琳法师: false, 贝拉炎头队长: "second", [`${"长".repeat(33)}`]: true } })).skinForms)
      .toEqual({ 嘉然然龙: true, 乃琳法师: false });
    expect(loadSettings(store({ skinForms: [true] })).skinForms).toEqual({});
  });
});
