import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const base = process.env.DG_QA_BASE || "http://localhost:3317";
const work = resolve(".agent-bus/work/dg-qa-fixes-20261206");
const guard = () => { if (existsSync(".agent-bus/state/STOP")) throw new Error("HALT_FLAG_PRESENT"); };
guard(); mkdirSync(`${work}/browser-tmp`, { recursive: true });
process.env.TEMP = process.env.TMP = `${work}/browser-tmp`;
guard();
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const results = [];
const entry = (country, lang, question) => `${base}/live-consultation-1?${new URLSearchParams({ src: "cicabelle-app", country, lang, ...(question ? { q: question } : {}) })}`;
async function session(consented = false, locale = "en-US") {
  const context = await browser.newContext({ locale, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const posts = [];
  const errors = [];
  await context.addInitScript(consented => { if (consented) localStorage.setItem("dg_ai_consent_v1", "yes"); }, consented);
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    if (url.pathname === "/api/voice-agent") {
      const input = route.request().postDataJSON();
      posts.push(input);
      const language = input.utterance.startsWith("Can I") ? "en" : input.language;
      return route.fulfill({ json: { language, rtl: language === "ar", phase: "question", reply: language === "ar" ? "ما نوع بشرتك؟" : "What is your skin type?", slots: input.slots, products: [] } });
    }
    if (url.pathname.startsWith("/api/voice-agent/")) return route.fulfill({ status: 503, json: { error: "Disabled in local QA" } });
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  return { context, page, posts, errors };
}
async function test(id, fn) {
  if (process.env.DG_QA_FILTER && !id.includes(process.env.DG_QA_FILTER)) return;
  guard();
  try { const detail = await fn(); results.push({ id, status: "pass", detail }); }
  catch (error) { results.push({ id, status: "fail", detail: error.stack }); }
  console.log(`${results.at(-1).status.toUpperCase()} ${id}${results.at(-1).status === "fail" ? `: ${results.at(-1).detail}` : ""}`);
}
async function documentLanguage(page, lang) {
  await page.waitForFunction(lang => document.documentElement.lang === lang && document.documentElement.dir === (lang === "ar" ? "rtl" : "ltr"), lang);
}
async function agree(page) { await page.locator(".cc-consent-yes").click(); await page.locator(".va-composer input").waitFor(); }
async function send(page, text) {
  await page.locator(".va-composer input").fill(text);
  await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname === "/api/voice-agent"), page.locator(".va-send").click()]);
  await page.locator(".va-send .va-spin-icon").waitFor({ state: "hidden" });
}

try {
  for (const stage of ["start", "recommendations"]) for (const failure of ["html", "empty", "network"]) await test(`widget-${stage}-${failure}`, async () => {
    const s = await session();
    try {
      const endpoint = stage === "start" ? "chat/start" : "recommendations";
      if (stage !== "start") await s.page.route("**/api/chat/start", route => route.fulfill({ json: { sessionId: "qa-session", tenant: { id: "qa-tenant" } } }));
      await s.page.route(`**/api/${endpoint}`, route => failure === "network" ? route.abort("failed") : route.fulfill({ status: 500, contentType: "text/html", body: failure === "html" ? "<p>Unavailable</p>" : "" }));
      await s.page.goto(`${base}/demo`);
      await s.page.locator(".widget-panel .primary-button").click();
      if (stage !== "start") {
        await s.page.locator(".widget-panel textarea").waitFor();
        await s.page.locator(".widget-panel .primary-button").click();
      }
      await s.page.locator(".widget-panel .error-text").waitFor();
      assert.equal(await s.page.locator(".widget-panel .spin").count(), 0);
      assert.equal(await s.page.locator(".widget-panel .primary-button").isEnabled(), true);
      assert.deepEqual(s.errors, []);
      return { errorVisible: true, spinnerGone: true, retryEnabled: true };
    } finally { await s.context.close(); }
  });
  for (const lang of ["en", "ar"]) await test(`product-contrast-${lang}`, async () => {
    const s = await session(true);
    try {
      await s.page.route("**/api/chat/start", route => route.fulfill({ json: { sessionId: "qa-session", tenant: { id: "qa-tenant" } } }));
      await s.page.route("**/api/recommendations", route => route.fulfill({ json: { recommendation: { summary: "A simple skin routine", items: [{}], safety: { level: "LOW", recommendationAllowed: true } }, explanation: "Local QA fixture" } }));
      await s.page.goto(`${base}/live-consultation-1?lang=${lang}&country=AE`);
      await s.page.locator(".cc-alt-toggle").click();
      await s.page.locator(".lcx-search input").fill("I have dull skin and want a simple routine");
      await s.page.locator(".lcx-search-submit").click();
      await s.page.locator(".live-intake-panel .primary-button").click();
      const button = s.page.locator(".product-card-actions a:not(.add-single-cart)").first();
      await button.waitFor();
      const contrast = await button.evaluate(el => {
        const style = getComputedStyle(el);
        const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const fg = luminance(style.color), bg = luminance(style.backgroundColor);
        return { foreground: style.color, background: style.backgroundColor, ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) };
      });
      assert(contrast.ratio >= 4.5, JSON.stringify(contrast));
      assert.deepEqual(s.errors, []);
      return contrast;
    } finally { await s.context.close(); }
  });
  await test("legacy-form-Arabic-browser", async () => {
    const s = await session(true, "ar-SA");
    try {
      await s.page.goto(`${base}/live-consultation-1`);
      await s.page.locator(".cc-alt-toggle").click();
      await s.page.locator(".lcx").waitFor();
      assert.equal(await s.page.locator(".lcx").getAttribute("lang"), "ar");
      assert.equal(await s.page.locator(".lcx-nav select").inputValue(), "ar");
      await documentLanguage(s.page, "en");
      assert.equal(new URL(s.page.url()).searchParams.has("lang"), false);
      return { form: "ar", page: "en", urlUnchanged: true };
    } finally { await s.context.close(); }
  });
  for (const country of ["AE", "SA", "KW"]) for (const lang of ["en", "ar"]) {
    await test(`${country}-${lang}-q-returning`, async () => {
      const s = await session(true);
      const question = "Can I use this cleanser every day?";
      try {
        await Promise.all([
          s.page.waitForResponse(r => new URL(r.url()).pathname === "/api/voice-agent"),
          s.page.goto(entry(country, lang, question)),
        ]);
        await s.page.waitForFunction(() => !new URL(location.href).searchParams.has("q"));
        await documentLanguage(s.page, lang);
        assert.equal(s.posts.filter(p => p.utterance === question).length, 1);
        const count = s.posts.length;
        await s.page.locator(".cc-lang").click();
        await documentLanguage(s.page, lang === "ar" ? "en" : "ar");
        assert.equal(s.posts.length, count);
        await s.page.reload();
        await s.page.locator(".va-composer input").waitFor();
        assert.equal(s.posts.filter(p => p.utterance === question).length, 1);
        return { openingQuestionPosts: 1, questionRemovedFromUrl: true, toggleDoesNotReplay: true };
      } finally { await s.context.close(); }
    });
    for (const returning of [false, true]) await test(`${country}-${lang}-${returning ? "returning" : "first"}`, async () => {
      const s = await session(returning);
      try {
        await s.page.goto(entry(country, lang));
        await documentLanguage(s.page, lang);
        if (!returning) {
          await s.page.locator(".cc-consent").waitFor();
          assert.equal(await s.page.locator(".va-composer").count(), 0);
          assert.equal(s.posts.length, 0);
          await agree(s.page);
        } else await s.page.locator(".va-composer input").waitFor();
        assert.equal(await s.page.locator(".cc-bar-cta").count(), 0);
        await send(s.page, "CeraVe");
        await send(s.page, "50 ml");
        assert(s.posts.every(p => p.language === lang));
        await documentLanguage(s.page, lang);
        assert.equal(new URL(s.page.url()).searchParams.get("lang"), lang);
        await send(s.page, "Can I use this cleanser every day?");
        await documentLanguage(s.page, lang);
        assert.equal(new URL(s.page.url()).searchParams.get("lang"), lang);
        assert.deepEqual(s.errors, []);
        return { posts: s.posts.length, document: lang, pageLanguageUnaffected: true };
      } finally { await s.context.close(); }
    });
    for (const via of ["link", "browser-back"]) await test(`${country}-${lang}-q-privacy-${via}`, async () => {
      const s = await session();
      const question = lang === "ar" ? "هل هذا الغسول مناسب لبشرتي؟" : "Can I use this cleanser every day?";
      try {
        await s.page.goto(entry(country, lang, question));
        await s.page.waitForFunction(() => !new URL(location.href).searchParams.has("q"));
        await s.page.locator(".cc-consent-more").click();
        await s.page.waitForURL("**/privacy-policy?**");
        await documentLanguage(s.page, lang);
        assert.equal(s.posts.length, 0);
        if (country === "SA" && via === "link") {
          guard(); await s.page.screenshot({ path: `${work}/privacy-SA-${lang}.png`, fullPage: true });
        }
        if (via === "link") await s.page.locator(".share-link").click();
        else await s.page.goBack();
        await s.page.locator(".cc-consent-yes").waitFor();
        await documentLanguage(s.page, lang);
        const url = new URL(s.page.url());
        assert.equal(url.searchParams.has("q"), false);
        for (const [key, value] of Object.entries({ src: "cicabelle-app", country, lang })) assert.equal(url.searchParams.get(key), value);
        await Promise.all([s.page.waitForResponse(r => new URL(r.url()).pathname === "/api/voice-agent"), agree(s.page)]);
        assert.equal(s.posts.filter(p => p.utterance === question).length, 1);
        if (via === "link") {
          await s.page.goBack();
          await s.page.waitForURL("**/privacy-policy?**");
          await documentLanguage(s.page, lang);
          assert.equal(await s.page.locator(".content-page header").evaluate(el => getComputedStyle(el).direction), lang === "ar" ? "rtl" : "ltr");
          await s.page.locator(".share-link").click();
        } else await s.page.reload();
        await s.page.locator(".va-composer input").waitFor();
        assert.equal(s.posts.filter(p => p.utterance === question).length, 1);
        assert.deepEqual(s.errors, []);
        return { openingQuestionPosts: 1, contextPreserved: true, privacyDirection: lang };
      } finally { await s.context.close(); }
    });
    for (const path of ["/does-not-exist", "/fr/live-consultation-1", "/eng/live-consultation-1", "/not-a-locale/live-consultation-1", "/ar-SA/privacy-policy/web", `/${lang}/does-not-exist`, `/${lang}/privacy-policy/invalid`, `/${lang}/faq`]) await test(`${country}-${lang}-404-${path}`, async () => {
      const s = await session();
      try {
        const response = await s.page.goto(`${base}${path}?src=cicabelle-app&country=${country}&lang=${lang}`);
        assert.equal(response.status(), 404);
        await documentLanguage(s.page, "en");
        assert.equal(await s.page.locator("h1").innerText(), "Page not found");
        assert(await s.page.locator('link[rel="stylesheet"]').count() > 0);
        assert.match(await s.page.locator("html").getAttribute("class"), /variable/);
        assert.match(await s.page.locator('meta[name="robots"]').first().getAttribute("content"), /noindex/);
        if (country === "AE" && lang === "en" && path === "/fr/live-consultation-1") {
          guard(); await s.page.screenshot({ path: `${work}/global-404.png` });
        }
        return { status: 404, styled: true, document: "en/ltr", indexable: false };
      } finally { await s.context.close(); }
    });
    for (const path of [`/${lang}/live-consultation-1`, ...["web", "app-AE", "app-SA", "app-KW"].map(c => `/${lang}/privacy-policy/${c}`)]) await test(`${country}-${lang}-internal-${path}`, async () => {
      const s = await session();
      try {
        const response = await s.page.goto(`${base}${path}?src=cicabelle-app&country=${country}&lang=${lang}&extra=keep`);
        const redirected = response.request().redirectedFrom();
        assert(redirected, "internal URL did not redirect");
        const first = await redirected.response();
        assert.equal(first.status(), 308);
        assert.equal(first.headers()["x-robots-tag"], "noindex");
        const target = new URL(first.headers().location, base);
        assert.equal(target.pathname, path.includes("privacy") ? "/privacy-policy" : "/live-consultation-1");
        assert.equal(target.searchParams.get("extra"), "keep");
        assert.equal(target.searchParams.get("country"), country);
        await documentLanguage(s.page, lang);
        return { status: first.status(), location: target.pathname, queryPreserved: true };
      } finally { await s.context.close(); }
    });
  }
} finally {
  await browser.close();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  guard(); writeFileSync(`${work}/browser-${stamp}.json`, JSON.stringify(results, null, 2));
  console.log(`RESULT ${results.filter(r => r.status === "pass").length}/${results.length} passed`);
  if (results.some(r => r.status === "fail")) process.exitCode = 1;
}
