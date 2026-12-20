import { expect, it } from "vitest";
import { MainAccountApi } from "./mainAccount";

it("sends the current Cap token for registration and password recovery only", async () => {
  const calls: unknown[] = [];
  const api = new MainAccountApi("https://len5010.top/dynamics/api/", async (url, init) => {
    calls.push([url, JSON.parse(String(init?.body))]);
    return Response.json({ ok: true });
  });
  await api.sendRegistrationCode("test@example.com", "signup-token");
  await api.requestPasswordReset("tester", "reset-token");
  await api.sendEmailCode("session", "bind@example.com");
  expect(calls).toEqual([
    ["https://len5010.top/dynamics/api/auth/register/code", { client_id: "asoultappo", email: "test@example.com", capToken: "signup-token" }],
    ["https://len5010.top/dynamics/api/auth/password-reset/request", { client_id: "asoultappo", account: "tester", capToken: "reset-token" }],
    ["https://len5010.top/dynamics/api/account/email", { email: "bind@example.com" }],
  ]);
});
