import { reactive } from "vue";

export interface FmNoticeAction {
  label: string;
  op: string;
  args?: unknown[];
}

export interface FmNotice {
  text: string;
  action?: FmNoticeAction;
}

export const fmNotices = reactive<FmNotice[]>([]);

export function fmNotify(text: string, action?: FmNoticeAction): void {
  fmNotices.push(action ? { text, action } : { text });
}

export function dismissFmNotice(): void {
  fmNotices.shift();
}
