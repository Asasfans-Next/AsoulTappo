<script setup lang="ts">
// Someone else's profile, read only. A room partner's comes from the room server, a board row's from the board.
// The own profile is the 排行 page, which shows the same card editable.
import { computed, defineAsyncComponent, ref } from "vue";
import type { ManifestCard } from "../manifest";
import type { RankedSave } from "../net/api";
import type { Member, MemberProfile } from "../net/protocol";
import type { PhotoItem } from "../photocards";
import type { CardPlace } from "../photo/place";
import { showcaseEntries, type ShowcaseEntry } from "../showcase";
import { loadBoardProfile } from "../stores/player";
import { loadProfile, members, shownNick } from "../stores/room";
import { settings } from "../stores/settings";
import { getPlate } from "../pet/plates";
import Modal from "../ui/Modal.vue";
import CardDetail from "./CardDetail.vue";
import ProfileCard from "./ProfileCard.vue";

const PhotoViewer = defineAsyncComponent(() => import("./photo/PhotoViewer.vue"));

/** `id` is a room partner's member id; `row` a save on one of the 排行 page's boards. */
const props = defineProps<{ id?: string; row?: Omit<RankedSave, "rank"> }>();
const emit = defineEmits<{ close: [] }>();

// A partner who leaves stays on screen as last seen until the profile closes.
const found = props.id ? members.get(props.id) : undefined;
let last: Member | null = found ? { ...found } : null;
const partner = computed(() => {
  const now = props.id ? members.get(props.id) : undefined;
  if (now) last = { ...now };
  return last;
});
const who = computed(() => props.row ?? partner.value);
if (!who.value) emit("close");

const name = computed(() => (who.value ? shownNick(who.value) : ""));
/** The plate on the banner, only while partners' plates are shown. */
const plate = computed(() => (settings.showPlates ? getPlate(who.value?.plate) : null));

/** Undefined while it loads, null when the server did not answer. */
const remote = ref<MemberProfile | null | undefined>(undefined);
void (props.row ? loadBoardProfile(props.row.id) : props.id ? loadProfile(props.id) : Promise.resolve(null))
  .then((p) => { remote.value = p; });
const showcase = computed(() => showcaseEntries(remote.value?.showcase ?? []));
const progress = computed(() => (remote.value === undefined ? undefined : remote.value?.progress ?? null));

/** A card opened from the profile, as a preview: this save may not own it. */
const viewing = ref<ManifestCard | null>(null);
/** A photocard opened from the profile, as the album opens it, with the others on show to step through. */
const looking = ref<{ item: PhotoItem; list: PhotoItem[]; from?: CardPlace } | null>(null);
function openEntry(entry: ShowcaseEntry, from?: CardPlace) {
  if (entry.card) viewing.value = entry.card;
  else looking.value = { item: entry.photo, list: showcase.value.flatMap((e) => (e.photo ? [e.photo] : [])), from };
}
function stepPhoto(item: PhotoItem) {
  if (looking.value) looking.value = { item, list: looking.value.list };
}
</script>

<template>
  <CardDetail v-if="viewing" :card="viewing" preview @close="viewing = null" />
  <PhotoViewer
    v-else-if="looking" :key="looking.item.series" :item="looking.item" :list="looking.list" :from="looking.from" @step="stepPhoto" @close="looking = null"
  />
  <Modal v-else :title="`${name}的主页`" wide @close="emit('close')">
    <ProfileCard
      :plate="plate" :name="name" :character="who?.character ?? ''" :showcase="showcase" :progress="progress"
      :status="partner?.status" :failed="remote === null" @open="openEntry"
    />
  </Modal>
</template>
