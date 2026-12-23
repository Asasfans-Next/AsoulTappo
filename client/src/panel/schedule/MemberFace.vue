<script setup lang="ts">
// A member at the keyboard, hands and all, standing on whatever is under it: on the calendar, in the week and on the tickets a member is
// told by the face, not by a colour. Its width is the parent's to give; it stands on its bottom edge.
import { computed } from "vue";
import { DEFAULT_CALENDAR_MEMBERS } from "../../calendar/types";
import { getCharacter } from "../../characters";
import PetBust from "../PetBust.vue";
import { memberColorForId } from "./scheduleView";

const props = defineProps<{ id: string; /** Drawn larger than a thumbnail. */ detail?: boolean }>();
const pet = computed(() => {
  const character = DEFAULT_CALENDAR_MEMBERS[props.id]?.characterId;
  return character ? getCharacter(character) : undefined;
});
</script>

<template>
  <span class="member-face" :style="{ '--m': memberColorForId(id) ?? undefined }"><PetBust v-if="pet" :src="pet.bg" :hands="pet" :detail="detail" /></span>
</template>

<style scoped>
.member-face {
  display: inline-flex;
  align-items: flex-end;
  flex: none;
}
.member-face > svg {
  display: block;
  width: 100%;
  height: auto;
}
</style>
