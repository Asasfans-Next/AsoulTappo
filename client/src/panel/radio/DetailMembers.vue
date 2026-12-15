<script setup lang="ts">
import type { MemberName } from "../../fm/asfm";
import { openRadioDetail } from "../../radio/nav";
import { useMemberAvatars } from "../../radio/useRadioData";
import Cover from "./Cover.vue";

defineProps<{ members: readonly MemberName[] }>();
const avatars = useMemberAvatars();
</script>

<template>
  <span class="members">
    <button
      v-for="name in members" :key="name" type="button" class="ui-btn small ghost"
      @click="openRadioDetail('member', name)"
    >
      <Cover v-if="avatars.get(name)" :url="avatars.get(name)" size="xs" />{{ name }}
    </button>
  </span>
</template>

<style scoped>
.members { display: flex; flex-wrap: wrap; gap: 4px; }
.members .ui-btn { padding: 0 6px; }
.radio-cover { width: 22px; height: 22px; border-radius: 50%; }
</style>
