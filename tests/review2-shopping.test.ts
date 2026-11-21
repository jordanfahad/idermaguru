import { describe, expect, it } from "vitest";
import { classifyAside, classifyOpening } from "../src/services/voice-agent";
import { runSafetyTriage } from "../src/services/safety-triage";

describe("review 2 beauty vocabulary", () => {
  it.each([
    "Do you stock blue nail polish?", "I'd like a cleansing oil that removes long wear makeup",
    "عندكم روج بدرجة دم الغزال", "ابي جل مهدئ لحرق شمس خفيف", "عايزة جل ألوفيرا لحروق الشمس الخفيفة",
    "ابي ريتينال خفيف للمبتدئات", "ابي ماسك ترطيب من غير زيوت عطرية", "بدي ماسك للانتفاخ تحت عيني",
  ])("accepts beauty shopping at either stage: %s", text => {
    expect(classifyOpening(text)).toBeNull();
    expect(classifyAside(text)).toBeNull();
    expect(runSafetyTriage({ mainConcern: text }).recommendationAllowed).toBe(true);
  });
  it.each([
    "severe sunburn on my face", "My sunburn has blisters", "blistering burns on my shoulders",
    "حروق الشمس شديدة", "حرق شمس مع فقاعات", "فقاقيع مؤلمة مع حروق الشمس",
  ])("still refers severe or blistering burns: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern }).recommendationAllowed).toBe(false);
  });
});
