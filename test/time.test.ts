import { describe, expect, it } from "vitest";
import { addDays, dayEnd, dayStart, daysBetween, istDate, istHHMM } from "../src/core/time";

describe("IST time", () => {
  it("converts UTC to IST date and clock", () => {
    const ms = Date.parse("2026-12-13T18:30:00Z");
    expect(istDate(ms)).toBe("2026-12-14");
    expect(istHHMM(ms)).toBe("00:00");
    expect(istHHMM(Date.parse("2026-12-14T02:30:00Z"))).toBe("08:00");
  });
  it("computes day bounds and arithmetic", () => {
    expect(dayEnd("2026-12-14") - dayStart("2026-12-14")).toBe(86400000);
    expect(dayStart("2026-12-14")).toBe(Date.parse("2026-12-13T18:30:00Z"));
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-14", "2027-01-01")).toBe(18);
  });
});
