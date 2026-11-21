import { describe, expect, it } from "vitest";
import { classifyAside, classifyOpening } from "../src/services/voice-agent";

describe("cosmetic shopping vocabulary", () => {
  it.each([
    "بشرتي حساسة", "ابي مرطب من غير كحول", "a lightweight body lotion please",
    "cleansing balm for waterproof mascara", "منتج خالي من العطر", "احمرار خفيف بعد الحلاقة",
    "يدي تنشف بالشتا", "ابي ريتينول للمبتدئين", "ابي مزيل مكياج لطيف", "صعب وصفه",
  ])("accepts opening and follow-up: %s", text => {
    expect(classifyOpening(text)).toBeNull();
    expect(classifyAside(text)).toBeNull();
  });
  it.each([
    "what is the weather tomorrow", "who won the football last night", "do you sell iphones",
    "ما الطقس اليوم", "من فاز بالمباراة", "ابي احجز رحلة لدبي", "ابي جهاز كمبيوتر",
  ])("still rejects unrelated topics: %s", text => {
    expect(classifyOpening(text)).toBe("offtopic");
    expect(classifyAside(text)).toBe("offtopic");
  });
});
