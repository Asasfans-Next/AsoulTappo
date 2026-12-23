import { describe, expect, it } from "vitest";
import type { LiveTicketMember, LiveTicketType } from "../../net/api";
import { ticketShape } from "./shape";

const shape = (type: LiveTicketType, members: LiveTicketMember[], title = "今日宜取暖", date = "2026-12-22") =>
  ticketShape({ type, members, title, date });

describe("ticketShape", () => {
  it("prints a ticket by the kind of broadcast and who is on it", () => {
    expect(shape("regular", ["fiona"])).toBe("film");
    expect(shape("radio", ["fiona"])).toBe("film");
    expect(shape("surprise", ["diana"])).toBe("slip");
    expect(shape("show", ["fiona", "gladys"])).toBe("film");
    expect(shape("show", ["asoul"])).toBe("crew");
    expect(shape("surprise", ["diana", "eileen", "bella"])).toBe("crew");
  });

  it("has a gala ticket for a show with a key visual, on its own day only", () => {
    const members: LiveTicketMember[] = ["diana", "eileen", "bella"];
    expect(shape("show", members, "六周年纪念直播: 好戏开场", "2026-12-26")).toBe("gala");
    expect(shape("show", members, "六周年纪念直播: 好戏开场", "2026-12-27")).toBe("crew");
  });
});
