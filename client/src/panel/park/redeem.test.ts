import { describe, expect, it } from "vitest";
import { mentionsRedeemCode, redeemMessage } from "./redeem";

describe("redeemMessage", () => {
  it("names each refusal of a code", () => {
    expect(redeemMessage("bad_code", "x")).toBe("兑换码不存在");
    expect(redeemMessage("code_expired", "x")).toBe("兑换码已过期");
    expect(redeemMessage("code_used_up", "x")).toBe("兑换码已领完");
    expect(redeemMessage("already_redeemed", "x")).toBe("已经兑换过了");
  });

  it("falls back to the server's message", () => {
    expect(redeemMessage("offline", "无法连接服务器")).toBe("无法连接服务器");
    expect(redeemMessage("stale", "")).toBe("兑换失败");
  });
});

describe("mentionsRedeemCode", () => {
  it("finds 兑换码 in the text or the title", () => {
    expect(mentionsRedeemCode({ title: "心宜生日快乐", body: "兑换码 XINYI1112，领 10 驼币" })).toBe(true);
    expect(mentionsRedeemCode({ title: "满月兑换码", body: "" })).toBe(true);
  });

  it("is false for announcements without one", () => {
    expect(mentionsRedeemCode({ title: "维护通知", body: "今晚 23 点停机维护" })).toBe(false);
    expect(mentionsRedeemCode({ title: "兑换驼币", body: "码在乐园" })).toBe(false);
    expect(mentionsRedeemCode({ title: "", body: null })).toBe(false);
  });
});
