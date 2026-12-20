import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { expect, it } from "vitest";
import { characters } from "../characters";
import { settings, loadSettings } from "../stores/settings";
import { setSkinForm, skinFormPin } from "../stores/skinForms";
import PetView from "../pet/PetView.vue";

it("keeps 心宜's cape choice on this device without enabling typing transitions", async () => {
  const name = "心宜2026生日";
  const skin = characters[name]!;
  expect(skin.withoutCape).toBeTruthy();
  expect(skin.form).toBeUndefined();
  expect(characters["心宜"]!.withoutCape).toBeUndefined();
  const show = (form: boolean | null) => renderToString(createSSRApp({
    render: () => h(PetView, { character: name, form, scale: 1 }),
  }));
  const previous = settings.skinForms;
  try {
    settings.skinForms = {};
    expect(await show(skinFormPin(name))).toContain(skin.bgSmall);
    setSkinForm(name, true);
    const saved = JSON.stringify({ skinForms: settings.skinForms });
    const restored = loadSettings({ getItem: () => saved });
    const html = await show(skinFormPin(name, restored.skinForms));
    expect(html).toContain(skin.withoutCape);
    expect(html).not.toContain(skin.bgSmall);
    expect(await show(null)).toContain(skin.bgSmall);
    setSkinForm(name, null);
    expect(await show(skinFormPin(name))).toContain(skin.bgSmall);
  } finally {
    settings.skinForms = previous;
  }
});
