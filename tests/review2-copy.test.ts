import { describe, expect, it } from "vitest";
import { agentCopy, describePhoto, fixedLines } from "../src/services/voice-agent";

describe("review 2 Arabic copy", () => {
  it.each([
    [1, "منتج واحد"], [2, "منتجان"], [3, "3 منتجات"], [4, "4 منتجات"],
    [10, "10 منتجات"], [11, "11 منتجاً"], [12, "12 منتجاً"],
  ] as const)("uses the right agreement for %i products", (count, quantity) => {
    expect(agentCopy("ar").result(count)).toContain(`فيه ${quantity}.`);
  });
  it("keeps revised fixed copy in the shared speech catalogue", () => {
    const copy = agentCopy("ar");
    expect(copy.noHairProducts).not.toContain("لعلاج");
    expect(copy.noHairProducts).toContain("ويمكن للصيدلي إرشادك");
    expect(fixedLines("ar")).toContain(copy.noHairProducts);
    for (let count = 1; count <= 9; count++) expect(fixedLines("ar")).toContain(copy.result(count));
  });
  it("describes visible cosmetic observations without medical reassurance", () => {
    const en = describePhoto(["Slight dryness"], "en");
    const ar = describePhoto(["جفاف خفيف"], "ar");
    expect(en).toContain("slight dryness");
    expect(en).toContain("choosing your skincare routine");
    expect(en).not.toContain("Nothing there that worries me");
    expect(ar).toContain("جفاف خفيف");
    expect(ar).toContain("لاختيار روتين العناية ببشرتك");
    expect(ar).not.toContain("لا شيء مقلق");
  });
});
