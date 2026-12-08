import { expect, it } from "vitest";
import { chinaDay, claimRefusal, END, firstMonthShow, inWindow, START } from "./firstMonth";

const china = (iso: string) => Date.parse(`${iso}+08:00`);

it("runs from 12-09 00:00 to the end of 12-10, China time", () => {
  expect(START).toBe(china("2026-12-09T00:00:00"));
  expect(END).toBe(china("2026-12-11T00:00:00"));
  expect(inWindow(china("2026-12-08T23:59:59"))).toBe(false);
  expect(inWindow(china("2026-12-09T00:00:00"))).toBe(true);
  expect(inWindow(china("2026-12-10T23:59:59"))).toBe(true);
  expect(inWindow(china("2026-12-11T00:00:00"))).toBe(false);
});

it("names days by China time", () => {
  expect(chinaDay(china("2026-12-09T00:00:00"))).toBe("2026-12-09");
  expect(chinaDay(china("2026-12-09T23:59:59"))).toBe("2026-12-09");
  // 16:30 UTC on 12-09 is already 12-10 in China.
  expect(chinaDay(Date.UTC(2026, 11, 9, 16, 30))).toBe("2026-12-10");
});

it("fires the confetti on each day's first start and offers the gift until it is claimed", () => {
  const day1 = china("2026-12-09T09:00:00"), day2 = china("2026-12-10T21:00:00");
  expect(firstMonthShow(day1, [], false, true)).toEqual({ confetti: true, offer: true });
  expect(firstMonthShow(day1, ["2026-12-09"], false, true)).toEqual({ confetti: false, offer: true });
  expect(firstMonthShow(day1, ["2026-12-09"], true, true)).toBeNull();
  expect(firstMonthShow(day2, ["2026-12-09"], true, true)).toEqual({ confetti: true, offer: false });
  // A server without the park has no coins to give.
  expect(firstMonthShow(day1, [], false, false)).toEqual({ confetti: true, offer: false });
  expect(firstMonthShow(china("2026-12-11T00:00:00"), [], false, true)).toBeNull();
});

it("sorts the server's refusals", () => {
  expect(claimRefusal("already_redeemed")).toBe("claimed");
  expect(claimRefusal("login_required")).toBe("login");
  for (const code of ["bad_code", "code_expired", "code_used_up"]) expect(claimRefusal(code)).toBe("gone");
  for (const code of ["too_many_tries", "offline", "server_busy"]) expect(claimRefusal(code)).toBe("retry");
});
