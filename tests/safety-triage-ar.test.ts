import { describe, expect, it } from "vitest";
import { runSafetyTriage } from "../src/services/safety-triage";
import { arabicReferrals, arabicShopping, arabicUrgent } from "./fixtures/medical-safety";

describe("Arabic medical safety", () => {
  it.each(arabicUrgent)("escalates urgently: %s", (mainConcern) => {
    expect(runSafetyTriage({ mainConcern })).toMatchObject({ level: "URGENT", recommendationAllowed: false });
  });

  it.each(arabicReferrals)("refers: %s", (mainConcern) => {
    expect(runSafetyTriage({ mainConcern })).toMatchObject({ level: "REFER_CLINIC", recommendationAllowed: false });
  });

  it.each(arabicShopping)("keeps cosmetic shopping available: %s", (mainConcern, level) => {
    expect(runSafetyTriage({ mainConcern })).toMatchObject({ level, recommendationAllowed: true });
  });

  it.each([
    "ألم شديد", "إلم شديد", "آلم شديد", "الم شديد", "أَلَم شَدِيد", "ألــم شديد",
    "صعوبة في التنفس", "صعوبه في التنفس", "حمى مع طفح", "حمي مع طفح",
  ])("normalises Arabic spelling locally: %s", (mainConcern) => {
    expect(runSafetyTriage({ mainConcern }).level).toBe("URGENT");
  });

  it("checks Arabic in the remaining profile fields", () => {
    expect(runSafetyTriage({ mainConcern: "بقع داكنة", freeText: "شامة تغير لونها" }).recommendationAllowed).toBe(false);
    expect(runSafetyTriage({ mainConcern: "بقع داكنة", symptoms: ["صعوبة في التنفس"] }).level).toBe("URGENT");
  });
});
