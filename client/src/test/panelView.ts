// Exercise the native panel's shipping close/minimize template with the page under test in MainPanel's place.
import { compile } from "@vue/compiler-dom";
import { parse } from "@vue/compiler-sfc";
import * as Vue from "vue";
import panelSource from "../PanelApp.vue?raw";
import { ui } from "../stores/ui";

const template = parse(panelSource).descriptor.template!.content;
const panelRender = new Function("Vue", compile(template, { comments: false, prefixIdentifiers: true }).code)(Vue) as Vue.RenderFunction;
export function panelView(page: Vue.Component) {
  return Vue.defineComponent({
    components: { MainPanel: page }, setup: () => ({ ui, resetOwnPet() {} }), render: panelRender,
  });
}
