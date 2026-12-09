// Two-form skins held in one form on this device, picked on the backpack's stage. A skin left out changes form with
// typing (pet/SkinForm.ts). Only this device's pictures of the own pet follow it: partners see the typing rule.
import { settings } from "./settings";

/** PetView's `form` for skin [name]: true holds the second form, false the first, null lets typing decide. */
export function skinFormPin(name: string, forms: Readonly<Record<string, boolean>> = settings.skinForms): boolean | null {
  const form = forms[name];
  return typeof form === "boolean" ? form : null;
}

/** Holds skin [name] in [form]: true the second, false the first, null lets typing decide again. */
export function setSkinForm(name: string, form: boolean | null): void {
  const rest = Object.fromEntries(Object.entries(settings.skinForms).filter(([k]) => k !== name));
  settings.skinForms = form === null ? rest : { ...rest, [name]: form };
}
