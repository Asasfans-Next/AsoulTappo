import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

const m = vi.hoisted(() => ({
  parkTry: vi.fn(),
  status: null as unknown as import("vue").Ref<object | null>,
  noPark: null as unknown as import("vue").Ref<boolean>,
  account: null as unknown as import("vue").Ref<{ token: string } | null>,
}));
vi.mock("./park", async () => {
  const { ref: r } = await import("vue");
  m.noPark = r(false);
  return { parkTry: (...a: unknown[]) => m.parkTry(...a), noPark: m.noPark };
});
vi.mock("./player", async () => {
  const { ref: r } = await import("vue");
  m.status = r(null);
  m.account = r(null);
  return { status: m.status, activeAccount: () => m.account.value };
});
vi.mock("./guide", async () => {
  const { reactive } = await import("vue");
  return { panelQueue: reactive({ reward: false, reveal: false, firstMonth: false }) };
});

import { CODE } from "../firstMonth";
import { claimFirstMonth, closeFirstMonth, firstMonth, signInForFirstMonth, startFirstMonth } from "./firstMonth";
import { panelQueue } from "./guide";
import { settings } from "./settings";

const active = ref(true);
const ready = ref(true);
let stop: (() => void) | undefined;
const start = () => { stop = startFirstMonth(() => active.value, () => ready.value); };
const fail = (status: number, code: string) => ({ ok: false, error: { status, code, message: `msg ${code}`, detail: {} } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-09T10:00:00+08:00"));
  settings.firstMonthDays = [];
  settings.firstMonthClaimed = false;
  Object.assign(firstMonth, { open: false, phase: "claim", busy: false, note: "", burst: 0 });
  active.value = true;
  ready.value = true;
  m.status.value = { player: "p" };
  m.noPark.value = false;
  m.account.value = { token: "t" };
  m.parkTry.mockReset();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
});

it("waits for the panel, its queue and the status, then bangs and opens the gift", async () => {
  active.value = false;
  ready.value = false;
  m.status.value = null;
  start();
  active.value = true;
  await nextTick();
  ready.value = true;
  await nextTick();
  expect(firstMonth.burst).toBe(0);
  m.status.value = { player: "p" };
  await nextTick();
  // The bang first; the queue is held from then, the dialog follows.
  expect(firstMonth).toMatchObject({ open: false, burst: 1 });
  expect(panelQueue.firstMonth).toBe(true);
  vi.advanceTimersByTime(600);
  expect(firstMonth).toMatchObject({ open: true, phase: "claim" });
  expect(settings.firstMonthDays).toEqual(["2026-12-09"]);
});

it("pays the code and shows nothing more that day once claimed", async () => {
  start();
  vi.advanceTimersByTime(600);
  m.parkTry.mockResolvedValue({ ok: true, data: { redeemed: { shards: 0, coins: 10 } } });
  expect(await claimFirstMonth()).toBe(10);
  expect(m.parkTry).toHaveBeenCalledWith("POST", "/api/redeem", { code: CODE });
  expect(settings.firstMonthClaimed).toBe(true);
  expect(firstMonth.open).toBe(false);
  expect(panelQueue.firstMonth).toBe(false);
  // The panel closed and opened again.
  active.value = false;
  await nextTick();
  active.value = true;
  await nextTick();
  expect(firstMonth).toMatchObject({ open: false, burst: 1 });
});

it("bangs once more on the next day's first panel, without the dialog once claimed", () => {
  settings.firstMonthDays = ["2026-12-09"];
  settings.firstMonthClaimed = true;
  vi.setSystemTime(Date.parse("2026-12-10T08:00:00+08:00"));
  start();
  expect(firstMonth.burst).toBe(1);
  vi.advanceTimersByTime(600);
  expect(firstMonth.open).toBe(false);
  expect(panelQueue.firstMonth).toBe(false);
});

it("sends a guest save to sign in and comes back with the key once it has", async () => {
  m.account.value = null;
  start();
  vi.advanceTimersByTime(600);
  m.parkTry.mockResolvedValue(fail(403, "login_required"));
  await claimFirstMonth();
  expect(firstMonth).toMatchObject({ open: true, phase: "login" });
  signInForFirstMonth();
  expect(firstMonth.open).toBe(false);
  expect(panelQueue.firstMonth).toBe(false);
  m.account.value = { token: "new" };
  await nextTick();
  expect(firstMonth).toMatchObject({ open: true, phase: "claim" });
});

it("takes an earlier claim as claimed, closes on a missing code and says why on other failures", async () => {
  start();
  vi.advanceTimersByTime(600);
  m.parkTry.mockResolvedValue(fail(409, "already_redeemed"));
  await claimFirstMonth();
  expect(settings.firstMonthClaimed).toBe(true);
  expect(firstMonth.open).toBe(false);

  settings.firstMonthClaimed = false;
  firstMonth.open = true;
  m.parkTry.mockResolvedValue(fail(409, "bad_code"));
  await claimFirstMonth();
  expect(firstMonth.open).toBe(false);
  expect(settings.firstMonthClaimed).toBe(false);

  firstMonth.open = true;
  m.parkTry.mockResolvedValue(fail(0, "offline"));
  await claimFirstMonth();
  expect(firstMonth).toMatchObject({ open: true, note: "没连上服务器", busy: false });
  m.parkTry.mockResolvedValue(fail(429, "too_many_tries"));
  await claimFirstMonth();
  expect(firstMonth.note).toBe("msg too_many_tries");
});

it("shows nothing outside the two days, and no dialog on a server without the park's coins", () => {
  vi.setSystemTime(Date.parse("2026-12-11T00:00:00+08:00"));
  start();
  expect(firstMonth.burst).toBe(0);
  stop!();
  vi.setSystemTime(Date.parse("2026-12-09T10:00:00+08:00"));
  settings.firstMonthDays = ["2026-12-09"];
  m.noPark.value = true;
  start();
  vi.advanceTimersByTime(600);
  expect(firstMonth.open).toBe(false);
});

// Last: putting the dialog away holds for the rest of the module's life, as for the rest of the app's run.
it("keeps a dialog closed unclaimed away until the next start", async () => {
  start();
  vi.advanceTimersByTime(600);
  closeFirstMonth();
  expect(settings.firstMonthClaimed).toBe(false);
  active.value = false;
  await nextTick();
  active.value = true;
  await nextTick();
  expect(firstMonth.open).toBe(false);
});
