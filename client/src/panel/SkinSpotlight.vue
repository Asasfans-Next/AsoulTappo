<script setup lang="ts">
// The launch spotlight (stores/spotlight.ts): the release's new skins, once per device. A batch that takes the panel
// over has SignalSpotlight.vue instead. A batch of an invitation series (好戏开场) is an invitation to the show: the
// key visual its PV ends on across the top, the skins on warm paper under it. It waits under a draw's reveal, whose keys
// would reach it there.
import { computed } from "vue";
import { usePageActive } from "../composables/usePageActive";
import Modal from "../ui/Modal.vue";
import Icon from "../ui/Icon.vue";
import SkinArt from "./SkinArt.vue";
import { getCharacter } from "../characters";
import { characterColor, memberOf, skinTitle } from "../manifest";
import { readSpotlight, spotlight, spotlightShown } from "../stores/spotlight";
import { ui } from "../stores/ui";
import { panelQueue } from "../stores/guide";
import { poolFor, poolNow, runningBanners } from "../resonance";

const TILTS = [-3, 2.2, -1.4, 3.2];
/** The invitation's picture: the series' key visual with its lettering (characters.ts posterWhole). */
const inviteArt = computed(() =>
  spotlight?.invite ? spotlight.skins.map((name) => getCharacter(name)?.posterWhole).find(Boolean) ?? "" : "");
// Not while the panel is put away: its overlay is out of the page then (Modal.vue).
const active = usePageActive();
function resonate() {
  // The new skins may be a limited pool's: the page opens on the pool that has them, else where any of them is.
  const ids = spotlight?.skins.map((name) => `char:${name}`) ?? [];
  ui.pool = runningBanners(poolNow.value).find((b) => ids.some((id) => b.items.includes(id)))?.id
    ?? ids.map((id) => poolFor(id, poolNow.value)).find(Boolean) ?? "";
  ui.page = "resonance";
  readSpotlight();
}
</script>

<template>
  <Modal
    v-if="spotlight && !spotlight.signal && spotlightShown && !panelQueue.reveal && active" :key="spotlight.id" :title="spotlight.title" :heading="!inviteArt"
    :flush="!!inviteArt" wide @close="readSpotlight"
  >
    <div v-if="inviteArt" class="invite">
      <div class="invite-art"><img :src="inviteArt" alt="" draggable="false" /></div>
      <div class="invite-paper theme-keep">
        <ul class="lineup">
          <li v-for="(name, i) in spotlight.skins" :key="name" :style="{ '--tilt': `${TILTS[i % TILTS.length]}deg`, '--i': i }">
            <SkinArt :name="name" owned />
            <b>{{ skinTitle(name) }}</b>
            <small><i :style="{ background: characterColor(name) }" aria-hidden="true"></i>{{ memberOf(name) }}</small>
          </li>
        </ul>
        <div class="acts">
          <button type="button" class="ui-btn primary" @click="resonate"><Icon name="ticket" :size="15" />入场</button>
        </div>
      </div>
    </div>
    <template v-else>
      <span v-if="spotlight.title !== '新皮肤'" class="ui-tag gold">新皮肤</span>
      <ul class="lineup">
        <li v-for="(name, i) in spotlight.skins" :key="name" :style="{ '--tilt': `${TILTS[i % TILTS.length]}deg`, '--i': i }">
          <SkinArt :name="name" owned />
          <b>{{ skinTitle(name) }}</b>
          <small><i :style="{ background: characterColor(name) }" aria-hidden="true"></i>{{ memberOf(name) }}</small>
        </li>
      </ul>
      <div class="acts">
        <button type="button" class="ui-btn primary" @click="resonate"><Icon name="spark" :size="15" />去共鸣</button>
      </div>
    </template>
  </Modal>
</template>

<style scoped>
.lineup {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 18px;
  margin: 14px 0 0;
  padding: 0;
  list-style: none;
}
.lineup li {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  animation: deal var(--dur-slow) var(--ease-out) both;
  animation-delay: calc(var(--i) * 90ms + 120ms);
}
.lineup li :deep(.skin-art) { transform: rotate(var(--tilt)); }
/* The dialog title already names the series. */
.lineup li :deep(.edition) { display: none; }
.lineup b { margin-top: 8px; font-size: var(--fs-strong); font-weight: 800; }
.lineup small { display: flex; align-items: center; gap: 5px; color: var(--ink-2); font-size: var(--fs-label); }
.lineup small i { width: 3px; height: 10px; }
@keyframes deal {
  from { opacity: 0; transform: translateY(18px); }
}
.acts {
  display: flex;
  justify-content: flex-end;
  margin-top: 22px;
}
.acts .primary {
  min-width: 96px;
}
/* The invitation: the show's picture over the top, the three members and the lettering in it, and under a rose gold
 * rule its card of warm paper, framed in a thin rose gold line inside its edge. It is a thing in the hand, so the paper
 * stays warm and the ink dark in every look. */
.invite {
  --rose-gold: rgb(204 150 112);
  display: flex;
  flex-direction: column;
}
/* Tall enough for the lettering, which reaches nearly to the picture's foot, and the members' hats. */
.invite-art {
  aspect-ratio: 1.95;
  overflow: hidden;
  background: rgb(20 5 8);
  box-shadow: 0 2px 0 var(--rose-gold);
}
.invite-art img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 64%;
}
.invite-paper {
  position: relative;
  padding: 6px 26px 20px;
  background: radial-gradient(130% 90% at 50% 0%, #fffaf2, #f8ecdb);
  /* Printed paper in every look (theme-keep): its warm ink, also where the dark looks work ink out per element. */
  --paper: 1;
  --ink: #3a2a24;
  --ink-2: #6e5a50;
  --ink-solid: #3a2a24;
  --ink-solid-2: #6e5a50;
  --ink-paper: #3a2a24;
  --ink-paper-2: #6e5a50;
  color: var(--ink);
}
.invite-paper::before {
  content: "";
  position: absolute;
  inset: 10px;
  border: 1px solid color-mix(in srgb, var(--rose-gold) 70%, transparent);
  border-radius: 6px;
  pointer-events: none;
}
.invite .lineup {
  margin-top: 16px;
}
.invite .acts {
  position: relative;
  margin-top: 12px;
}
</style>

<style>
/* The close key over the invitation's picture. */
.sheet:has(> .sheet-body > .invite) .sheet-head .x {
  color: #fff;
  filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.6));
}
</style>
