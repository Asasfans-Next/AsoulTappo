import { ref } from "vue";
import type { LiveAlert } from "../calendar/types";

export const activeLiveAlert = ref<LiveAlert | null>(null);

export function dismissLiveAlert(_ack = true): void {
  activeLiveAlert.value = null;
}

export function startLiveCalendarClock(): () => void {
  return () => {};
}
