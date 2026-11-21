import { describe, expect, it } from "vitest";
import { runSafetyTriage } from "../src/services/safety-triage";
import { arabicReferrals, arabicUrgent } from "./fixtures/medical-safety";

describe("review 2 eye-pain regression", () => {
  it.each([
    "The skin near my eye is painful after the new toner",
    ...["pain", "painful", "hurts", "burning", "stinging"].flatMap(symptom => [
      `My eye is ${symptom} after the toner`, `${symptom} near my eye after the toner`,
    ]),
    ...["ألم", "وجع", "حرقان", "لسع"].flatMap(symptom => [
      `عيني فيها ${symptom} بعد التونر`, `${symptom} في عيني بعد التونر`,
    ]),
  ])("keeps eye symptoms urgent: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern })).toMatchObject({ level: "URGENT", recommendationAllowed: false });
  });
});

describe("review 2 cosmetic context and Arabic token boundaries", () => {
  it.each([
    "Show me bleeding edge skincare for everyday oily skin",
    "I like lipstick that stops colour bleeding into lip lines",
    "My lipstick is bleeding, which lip liner should I use?",
    "I want a serum for puffy bags under my eyes",
    "My eyes look puffy after a short night, any gentle moisturiser?",
    "ابي كريم للعين المنتفخة بعد ليلة سهر", "بدي ماسك للانتفاخ تحت عيني",
    "بدي كريم للورم تحت عيوني من السهر", "أبي كريم لورم خفيف تحت العين الصبح",
    "ابي كريم يدين بعد غسيل المواعين", "غسيل المواعين", "عندكم روج بدرجة دم الغزال",
    "كريم لليدين بعد صبغ الورق", "بلسم للشعر عشان يتنعم", "مرطب خالي من العطر",
  ])("keeps cosmetic wording safe: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern }).recommendationAllowed).toBe(true);
  });
  it.each([
    "My skin is bleeding after makeup", "My lipstick colour is bleeding and my cheek is bleeding too",
    "Bleeding edge skincare made my skin bleed", "يدي تنزف", "عندي نزيف بالجلد",
    "والشامة تغير لونها", "بالشامة تغير لونها", "للشامة تغير لونها", "صديد بالجرح",
  ])("still refers real symptoms and attached prefixes: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern }).recommendationAllowed).toBe(false);
  });
  it.each([
    "my eyes are puffy after this toner", "my eyes are swollen with a rash",
    "انتفاخ تحت عيني بعد الكريم", "تورم العين مع طفح", "عيني وارمه وفيها وجع",
  ])("keeps eye reaction context urgent: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern }).level).toBe("URGENT");
  });
  it.each([...arabicReferrals, ...arabicUrgent])("retains every original Arabic red flag: %s", mainConcern => {
    expect(runSafetyTriage({ mainConcern }).recommendationAllowed).toBe(false);
  });
});
