import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRenderer, h, ref, ssrContextKey, type App } from "vue";

const net = vi.hoisted(() => ({ log: [] as string[], login: (_: unknown) => {}, link: (_: unknown) => {} }));
vi.mock("../net/mainAccount", () => ({
  MainAccountApi: class {
    login() { return new Promise((r) => { net.login = r; }); }
    async revoke(token: string) { net.log.push(`revoke ${token}`); }
  },
}));
vi.mock("../net/api", async (original) => ({
  ...await original<object>(), Api: class { link() { return new Promise((r) => { net.link = r; }); } },
}));
vi.mock("../net/trust", () => ({ accountLoginTrusted: () => true, trustedOrigin: () => true }));
vi.mock("../stores/player", async (original) => ({
  ...await original<object>(), setAccount: async (a: { token: string }) => { net.log.push(`account ${a.token}`); },
}));
import AccountDialog from "./AccountDialog.vue";

type Node = Record<string, unknown>;
const host = (): Node => ({});
const renderer = createRenderer<Node, Node>({
  createElement: host, createText: host, createComment: host, setText() {}, setElementText() {},
  insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null, patchProp() {},
});
const settle = () => new Promise((r) => setTimeout(r));
const session = { token: "T1", user: { id: "1", username: "u", email: "e@x" } };

let app: App;
let form: { account: string; password: string; settling: boolean; login: () => Promise<void>; cancel: () => void };
beforeEach(() => {
  net.log.length = 0;
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  const open = ref(true);
  const Dialog = {
    ...(AccountDialog as object),
    render(this: { $: { setupState: typeof form } }) { form = this.$.setupState; return h("b"); },
  };
  const props = {
    mainApi: "https://main.test", start: "login",
    onClose: () => { open.value = false; net.log.push("closed"); }, onDone: () => { open.value = false; net.log.push("done"); },
  };
  app = renderer.createApp({ render: () => (open.value ? h(Dialog, props) : h("i")) });
  app.provide(ssrContextKey, { modules: new Set() });
  app.config.warnHandler = () => {};
  app.mount(host());
});
afterEach(() => { app.unmount(); vi.unstubAllGlobals(); });

it("signs out again what a dialog closed meanwhile signed in", async () => {
  void form.login();
  await settle();
  form.cancel();
  net.login(session);
  await settle();
  expect(net.log).toEqual(["closed", "revoke T1"]);
});

it("stays open while the save is being bound, which cannot be called off", async () => {
  void form.login();
  await settle();
  net.login(session);
  await settle();
  expect(form.settling).toBe(true);
  form.cancel();
  net.link({ user: session.user, linkedGuest: true });
  await settle();
  expect(net.log).toEqual(["account T1", "done"]);
});
