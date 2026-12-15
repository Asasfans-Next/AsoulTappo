import { computed, ref, shallowRef, watchEffect } from "vue";
import { fetchMembers, type FmRequestOptions } from "../fm/api";
import { ApiError } from "../fm/api-core";

/** Reads a catalog entry again when the ID used by the request changes. */
export function useRadioData<T>(request: (options: FmRequestOptions) => Promise<T>, initial?: T) {
  const data = shallowRef(initial);
  const status = ref<"loading" | "ready" | "missing" | "failed">(initial ? "ready" : "loading");
  const attempt = ref(0);

  watchEffect(async cleanup => {
    if (!attempt.value && initial) return;
    const controller = new AbortController();
    const { signal } = controller;
    cleanup(() => controller.abort());
    data.value = undefined;
    status.value = "loading";
    try {
      const result = await request({ signal });
      if (signal.aborted) return;
      data.value = result;
      status.value = "ready";
    } catch (error) {
      if (!signal.aborted) status.value = error instanceof ApiError && error.status === 404 ? "missing" : "failed";
    }
  });
  return { data, status, retry: () => attempt.value++ };
}

export function useMemberAvatars() {
  const { data } = useRadioData(fetchMembers);
  return computed(() => new Map(data.value?.map(member => [member.name, member.avatarUrl])));
}
