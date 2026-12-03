// The server refused a request because this version is below its minimum (426 client_outdated). Until the update is
// installed nothing the pet earns is credited, and the shards shown stay at the last count the server sent. The desk
// says so over the pet (App.vue), and the release is asked for at once (stores/update.ts) instead of at the next
// half-hourly check. A request the server takes again clears it.
import { ref } from "vue";
import { ApiError } from "../net/api";

export const clientOutdated = ref(false);

/** Notes a refusal for being outdated; any other error leaves it as it is. */
export function noteRefusal(e: unknown): void {
  if (e instanceof ApiError && e.code === "client_outdated") clientOutdated.value = true;
}

/** A request went through: the server takes this version. */
export function noteAccepted(): void {
  clientOutdated.value = false;
}
