<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import wasm from "../assets/cap_wasm_bg.wasm?url";
import { trustedOrigin } from "../net/trust";

const props = defineProps<{ base: string }>();
const token = defineModel<string>({ required: true });
const host = ref<HTMLDivElement>();
const failed = ref(false);
let widget: (HTMLElement & { reset(): void }) | undefined;

async function load() {
  failed.value = false;
  try {
    if (!trustedOrigin(props.base)) throw new Error("账号服务不可用");
    window.CAP_CUSTOM_WASM_URL = wasm;
    await import("@cap.js/widget");
    if (!host.value) return;
    const el = document.createElement("cap-widget") as NonNullable<typeof widget>;
    el.setAttribute("data-cap-api-endpoint", props.base.replace(/\/+$/, "") + "/cap/");
    el.setAttribute("data-cap-lang", "zh-cn");
    el.setAttribute("data-cap-i18n-initial-state", "我不是机器人");
    el.setAttribute("data-cap-i18n-verifying-label", "正在验证…");
    el.setAttribute("data-cap-i18n-solved-label", "验证通过");
    el.setAttribute("data-cap-i18n-error-label", "验证失败，点击重试");
    el.addEventListener("solve", (event) => {
      if (widget === el) token.value = (event as CustomEvent<{ token: string }>).detail.token;
    });
    for (const name of ["reset", "error"]) el.addEventListener(name, () => {
      if (widget === el) token.value = "";
    });
    widget = el;
    host.value.replaceChildren(el);
  } catch {
    failed.value = true;
  }
}
onMounted(load);
onBeforeUnmount(() => { widget = undefined; });
defineExpose({ reset() { token.value = ""; widget?.reset(); } });
</script>

<template>
  <div ref="host" class="cap-host">
    <button v-if="failed" type="button" class="ui-btn" @click="load">重新加载人机验证</button>
    <span v-else>正在加载人机验证…</span>
  </div>
</template>

<style scoped>
.cap-host { --cap-widget-width: 100%; --cap-widget-height: 46px; }
.cap-host :deep(cap-widget) { display: block; font-size: 0; }
</style>
