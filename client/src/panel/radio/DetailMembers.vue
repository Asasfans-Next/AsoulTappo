<script setup lang="ts">
// Compact portrait keys link the credits on a session or work to each member's page.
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
      <Cover :url="avatars.get(name)" size="xs" />{{ name }}
    </button>
  </span>
</template>

<style scoped>
.members { display: flex; align-items: center; gap: 3px; margin-left: -5px; }
.members .ui-btn { padding: 0 5px; gap: 5px; }
.radio-cover { width: 22px; height: 22px; border-radius: 50%; }
</style>
