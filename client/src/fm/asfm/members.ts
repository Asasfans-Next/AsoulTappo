// Vendored from the Asasfans radio (fm/packages/shared), same author.
import type { PerformanceDTO } from "./types";

export const EXCLUDED_MEMBER_NAMES = [
  "向晚",
  "珈乐",
] as const;

export type ExcludedMemberName = (typeof EXCLUDED_MEMBER_NAMES)[number];

export const MEMBER_NAMES = [
  "嘉然",
  "贝拉",
  "乃琳",
  "心宜",
  "思诺",
] as const;

export type MemberName = (typeof MEMBER_NAMES)[number];
export type AnyMemberName = MemberName | ExcludedMemberName;

export function formatMembersLabel(members: readonly MemberName[], separator = "、"): string {
  if (members.length === 0) return "A-SOUL";
  return members.join(separator);
}

export function hasUncertainMembers({ members, verificationState }: Pick<PerformanceDTO, "members" | "verificationState">): boolean {
  return verificationState === "conflict" && members.length === 0;
}

export function formatPerformanceMembers(performance: Pick<PerformanceDTO, "members" | "verificationState">, separator = "、"): string {
  // Members still in dispute are left unnamed rather than flagged.
  if (hasUncertainMembers(performance)) return "";
  return formatMembersLabel(performance.members, separator);
}

export const REPLAY_UPLOADER_TIERS = ["official", "erchuang", "erchuang_legacy", "fan_archive"] as const;
export type ReplayUploaderTier = (typeof REPLAY_UPLOADER_TIERS)[number];
