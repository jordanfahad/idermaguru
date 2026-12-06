import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PrivacyPolicyPage from "../src/app/(site)/privacy-policy/page";
import { privacySections } from "../src/content/privacy";
import { faqItems } from "../src/content/site";
import { readFileSync } from "node:fs";
import ts from "typescript";

describe("privacy disclosures", () => {
  it("does not reintroduce stored photo or consent-record claims in the FAQ", () => {
    const photo = faqItems.find(item => item.q.includes("photo"))!;
    expect(photo.a).toContain("we do not save it on our servers");
    expect(photo.arA).toContain("ولا نحفظها على خوادمنا");
    expect(photo.a + photo.arA).not.toMatch(/MVP|consent records|image deletion|سجل الموافقة/);
  });
  it("keeps authored copy on the changed surfaces free of dash and arrow glyphs", () => {
    for (const name of ["concierge-consultation", "live-consultation-search", "quiet-luxe-faq", "skin-advisor-widget"]) {
      const source = ts.createSourceFile(`${name}.tsx`, readFileSync(`src/components/${name}.tsx`, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node)) expect(node.text, name).not.toMatch(/[\u2013\u2014\u2190-\u21ff]/u);
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  });
  it.each(["en", "ar"])("shows the data-controls source, existing contact and both translations in %s", async lang => {
    const html = renderToStaticMarkup(await PrivacyPolicyPage({ params: Promise.resolve({ lang, context: "app-SA" }) }));
    expect(html).not.toMatch(/href="(?:https?:|mailto:)/);
    expect(html).toContain("OpenAI data controls");
    expect(html).toContain("hello@idermaguru.com");
    expect(html).toContain("no automatic expiry");
    expect(html).toContain("سجلات أمان");
    expect(html).not.toMatch(/consent records|Image upload|options to delete or export|with your messages/);
    expect(html).not.toMatch(/[\u2013\u2014\u2190-\u21ff]/u);
  });
  it("keeps styled external links on the web privacy page", async () => {
    const html = renderToStaticMarkup(await PrivacyPolicyPage({ params: Promise.resolve({ lang: "en", context: "web" }) }));
    expect(html).toContain('href="https://developers.openai.com/api/docs/guides/your-data"');
    expect(html).toContain('text-decoration:underline');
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
