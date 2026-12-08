// AsoulTappo's first month (满月, counted from the trailer on 2026-11-09): on China-time 12-09 and 12-10 the first start
// of each day fires confetti from the own pet, and a bubble over it offers a gift of coins, paid by the redeem code CODE
// (made on the server through /admin/codes, with as many uses as players and an expiry at END).

/** 2026-12-09 00:00 China time. */
export const START = Date.UTC(2026, 11, 8, 16);
/** 2026-12-11 00:00 China time. */
export const END = Date.UTC(2026, 11, 10, 16);
/** The redeem code the gift is paid by; the server compares codes without regard to case, dashes and spaces. */
export const CODE = "TAPPO满月";
export const COINS = 10;

const CHINA_MS = 8 * 3600 * 1000;

export function inWindow(ms: number): boolean {
  return ms >= START && ms < END;
}

/** The China-time day of [ms], "YYYY-MM-DD". */
export function chinaDay(ms: number): string {
  return new Date(ms + CHINA_MS).toISOString().slice(0, 10);
}

/**
 * What a start at [ms] shows: confetti on the first start of a China-time day (not yet in [days]), the gift's key
 * while it is not claimed on this device and the server has a park; "hello" alone when only the confetti is due.
 */
export function firstMonthShow(ms: number, days: readonly string[], claimed: boolean, hasPark: boolean):
  { confetti: boolean; offer: boolean } | null {
  if (!inWindow(ms)) return null;
  const confetti = !days.includes(chinaDay(ms));
  const offer = !claimed && hasPark;
  return confetti || offer ? { confetti, offer } : null;
}

/** How the bubble takes a refusal of POST /api/redeem with [code]. */
export function claimRefusal(code: string): "claimed" | "login" | "gone" | "retry" {
  if (code === "already_redeemed") return "claimed";
  if (code === "login_required") return "login";
  // No such code on this server (a server of one's own), past its expiry or used up: nothing to claim here.
  if (code === "bad_code" || code === "code_expired" || code === "code_used_up") return "gone";
  // Locked after wrong codes, offline, the server busy: the bubble says why and keeps its key.
  return "retry";
}
