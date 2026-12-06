import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PrivacyPolicyPage from "../src/app/(site)/privacy-policy/page";
import { privacySections } from "../src/content/privacy";

describe("privacy disclosures", () => {
  it.each(["en", "ar"])("shows the data-controls source, existing contact and both translations in %s", async lang => {
    const html = renderToStaticMarkup(await PrivacyPolicyPage({ params: Promise.resolve({ lang, context: "app-SA" }) }));
    expect(html).toContain('href="https://developers.openai.com/api/docs/guides/your-data"');
    expect(html).toContain('href="mailto:hello@idermaguru.com"');
    expect(html).toContain("no automatic expiry");
    expect(html).toContain("سجلات أمان");
    expect(html).not.toMatch(/consent records|Image upload|options to delete or export|with your messages/);
    expect(html).not.toMatch(/[\u2013\u2014\u2190-\u21ff]/u);
  });
  it("limits the consent promise to the chat and explains both voice paths", () => {
    const ai = privacySections.find(s => s.title === "AI processing by OpenAI")!;
    expect(ai.body).toContain("In that chat, nothing is sent to the AI until you agree");
    const voice = privacySections.find(s => s.title === "Voice processing")!;
    expect(voice.body).toContain("iPhones and iPads that support recording");
    expect(voice.body).toContain("Google's service in Chrome");
    expect(voice.arBody).toContain("خدمة التعرّف على الكلام");
  });
});
