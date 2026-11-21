import { describe, expect, it } from "vitest";
import { runSafetyTriage } from "../src/services/safety-triage";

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
