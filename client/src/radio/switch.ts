// Whether the radio is offered: the server names the catalog API (`/api/info` fmApi, stores/player.ts). The standalone
// edition has no radio.
import { computed } from "vue";
import { STANDALONE } from "../edition";
import { serverFmApi } from "../stores/player";

export const radioOn = computed(() => !STANDALONE && !!serverFmApi.value);
