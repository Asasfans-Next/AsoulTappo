<script setup lang="ts">
// Emotes at the dou dizhu table: a key opens the player's favourite emotes (the starter ones without any), and a pick
// plays it on the own pet for the other seats of the table. The table has no other way to talk. `up` is the key under
// the own pet at the table's foot: a white key whose sheet opens over it.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { assetUrl } from "../../asset";
import { starterEmotesOf } from "../../items";
import { getEmote } from "../../manifest";
import { emoteDdz } from "../../stores/ddz";
import { settings } from "../../stores/settings";
import Icon from "../../ui/Icon.vue";

defineProps<{ up?: boolean }>();
const MAX = 10;
const open = ref(false);
const root = ref<HTMLElement>();
const list = computed(() => (settings.favorites.length ? settings.favorites : starterEmotesOf(settings.character))
  .map((key) => ({ key, e: getEmote(key) })).filter((x) => x.e).slice(0, MAX));
function pick(key: string) {
  open.value = false;
  emoteDdz(key);
}
// A press anywhere else puts the tray away.
function away(e: PointerEvent) {
  if (open.value && !root.value?.contains(e.target as Node)) open.value = false;
}
onMounted(() => window.addEventListener("pointerdown", away, true));
onBeforeUnmount(() => window.removeEventListener("pointerdown", away, true));
</script>

<template>
  <div v-if="list.length" ref="root" class="emotes" :class="{ up }">
    <button type="button" class="ui-btn small" :class="{ ghost: !up }" title="表情" aria-label="表情" :aria-expanded="open" @click="open = !open">
      <Icon name="heart" :size="18" />
    </button>
    <Transition name="tray">
      <div v-if="open" class="tray" role="menu" aria-label="表情" :style="{ gridTemplateColumns: `repeat(${Math.min(5, list.length)}, 56px)` }">
        <button v-for="x in list" :key="x.key" type="button" class="ui-btn emo" role="menuitem" :title="x.e!.name" @click="pick(x.key)">
          <img :src="assetUrl(x.e!.thumb ?? x.e!.img)" :alt="x.e!.name" draggable="false" />
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.emotes { position: relative; pointer-events: auto; }
.emotes > .ui-btn { width: 40px; height: 36px; padding: 0; }
/* A sheet of paper under the key, at most five emotes to a row. */
.tray {
  position: absolute;
  right: 0;
  top: 42px;
  display: grid;
  gap: 7px;
  padding: 10px;
  border-radius: 16px;
  background: var(--surface);
  --paper: 1;
  color: var(--ground-ink, currentColor);
  box-shadow: 0 6px 16px -6px rgba(var(--shadow-rgb), 0.4);
}
.emo { width: 56px; height: 56px; padding: 0; }
.emo img { width: 46px; height: 46px; object-fit: contain; pointer-events: none; }
/* Under the own pet the key is as tall as the name beside it, and the sheet opens upward from its left edge. */
.emotes.up > .ui-btn { width: 38px; height: 28px; border-radius: 14px; }
.emotes.up .tray { right: auto; left: 0; top: auto; bottom: 36px; }
.emotes.up .tray-enter-active { transform-origin: 0 100%; }
.tray-enter-active { transition: opacity var(--dur-fast), scale var(--dur-fast) var(--ease-pop); transform-origin: 100% 0; }
.tray-enter-from { opacity: 0; scale: 0.85; }
.tray-leave-active { transition: opacity var(--dur-fast) var(--ease-in); }
.tray-leave-to { opacity: 0; }
</style>
