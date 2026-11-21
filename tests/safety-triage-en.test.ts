import { describe, expect, it } from "vitest";
import { runSafetyTriage } from "../src/services/safety-triage";
import { englishReferrals, englishShopping } from "./fixtures/medical-safety";

describe("English medication and diagnosis questions", () => {
  it.each(englishReferrals)("refers: %s", (mainConcern) => {
    expect(runSafetyTriage({ mainConcern })).toMatchObject({ level: "REFER_CLINIC", recommendationAllowed: false });
  });

  it.each(englishShopping)("preserves cosmetic shopping: %s", (mainConcern, level) => {
    expect(runSafetyTriage({ mainConcern })).toMatchObject({ level, recommendationAllowed: true });
  });
});
