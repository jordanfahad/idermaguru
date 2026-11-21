import { describe, expect, it } from "vitest";
import { runSafetyTriage } from "../src/services/safety-triage";

describe("shopping context does not become a medical referral", () => {
  it.each([
    "واقي شمس خال من العطور لأن بشرتي تحك", "منتج خالي من العطر", "مرطب خال من العطر للحكة",
    "صعب وصفه", "وصفة طبيعية للبشرة", "وصفة",
    "my medicine cabinet is full of serums", "I take my medicine at night, which moisturiser",
    "my eyes are puffy in the morning", "eye cream for dark circles",
    "mild eye swelling in the morning after poor sleep, which eye cream",
    "no eye pain, just puffy eyes after a late night", "عيوني منتفخة من السهر، أبي كريم",
  ])("allows shopping: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern }).recommendationAllowed).toBe(true);
  });
  it.each(["حبوب ملتهبة في وجهي", "التهاب بسيط حول الحبوب", "التهاب خفيف مع حب الشباب"])("uses caution for %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern })).toMatchObject({ level: "CAUTION", recommendationAllowed: true });
  });
  it.each([
    "التهاب حبوب مع صديد", "التهاب حول الحبوب مع حرارة", "عدوى حول الحبوب", "حبوب مع خراج",
    "التهاب حول الحبوب ينتشر", "التهاب شديد حول الحبوب", "خال فيه حكة", "وصفة طبية", "الدكتور كتب لي وصفة",
    "can I change my medication", "can I quit my medicine", "something alongside my medication",
    "replace my medicine", "use a serum instead of my medicine", "my doctor mentioned my medicine",
  ])("still refers: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern }).recommendationAllowed).toBe(false);
  });
  it.each([
    "my eye hurts", "eye pain after a cream", "my eyes are swollen after that serum",
    "my eyes are puffy this morning after a cream", "تورم عيني بعد الكريم", "عيوني منتفخة عقب السيروم",
    "عيني فيها وجع", "الم في عيني بعد سهر",
  ])("keeps real eye symptoms urgent: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern }).level).toBe("URGENT");
  });
});
