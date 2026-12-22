import { compileStyle, parse } from "vue/compiler-sfc";
import { expect, test } from "vitest";

const files = import.meta.glob<string>("../**/*.vue", { query: "?raw", import: "default", eager: true });

// A selector that ends in a bare `:is(.a, .b)` gets the component's scope attribute on the part before it. After
// `:root[data-theme]` that part is the page's root, which never carries it: the rule is dropped without a warning.
test("scoped theme rules keep the scope off the page's root", () => {
  expect(Object.keys(files).length).toBeGreaterThan(100);
  const dead = Object.entries(files).flatMap(([filename, source]) =>
    parse(source, { filename }).descriptor.styles.filter((style) => style.scoped).flatMap((style) =>
      compileStyle({ source: style.content, filename, id: "data-v-x", scoped: true }).code
        .match(/:root[^\s{},]*\[data-v-x\][^{},]*/g)?.map((selector) => `${filename}: ${selector.trim()}`) ?? []));
  expect(dead).toEqual([]);
}, 20_000);
