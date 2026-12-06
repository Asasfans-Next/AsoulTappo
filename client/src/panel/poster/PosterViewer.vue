<script setup lang="ts">
// A poster put together, over the whole panel: zoomed and panned as any artwork (ArtViewer.vue), the light running along
// its signatures once as it opens, and again from its key.
import { computed, ref, watch } from "vue";
import { getPoster } from "../../posters";
import Icon from "../../ui/Icon.vue";
import Modal from "../../ui/Modal.vue";
import ArtViewer from "../ArtViewer.vue";
import PosterBoard from "./PosterBoard.vue";

const props = defineProps<{ posterId: string }>();
const emit = defineEmits<{ close: [] }>();

const poster = computed(() => getPoster(props.posterId));
const board = ref<{ replay(): Promise<void>; ready: boolean } | null>(null);
watch(() => board.value?.ready, (ready, was) => { if (ready && !was) void board.value?.replay(); });
</script>

<template>
  <Modal v-if="poster" :title="poster.name" covered @close="emit('close')">
    <template #front>
      <ArtViewer :id="poster.id" :ratio="poster.width / poster.height" :label="poster.name" @close="emit('close')">
        <PosterBoard ref="board" :poster-id="poster.id" mode="whole" />
        <template #controls>
          <button type="button" class="ui-btn small ghost replay" title="重播" aria-label="重播" :disabled="!board?.ready" @click="board?.replay()">
            <Icon name="repeat" :size="14" />
          </button>
        </template>
      </ArtViewer>
    </template>
  </Modal>
</template>

<style scoped>
.replay {
  width: 28px;
  padding: 0;
}
</style>
