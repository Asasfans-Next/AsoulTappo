// The redeem dialog's line for each refusal of POST /api/redeem (protocol/PROTOCOL.md 兑换码). too_many_tries and
// login_required have their own states in the dialog; any other code shows the server's message.
const MESSAGES: Record<string, string> = {
  bad_code: "兑换码不存在",
  code_expired: "兑换码已过期",
  code_used_up: "兑换码已领完",
  already_redeemed: "已经兑换过了",
};

export function redeemMessage(code: string, message: string): string {
  return MESSAGES[code] ?? (message || "兑换失败");
}

/** An announcement gives out a redeem code: its title or text says 兑换码 (the notice board then offers 去兑换). */
export function mentionsRedeemCode(notice: { title?: string | null; body?: string | null }): boolean {
  return `${notice.title ?? ""}\n${notice.body ?? ""}`.includes("兑换码");
}
