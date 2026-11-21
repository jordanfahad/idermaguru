import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const base = process.env.DG_BASE || "http://127.0.0.1:3117";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw Error("Local review only");
const work = path.resolve(".agent-bus/work/dg-fixes2-20261121");
const guard = () => { if (fs.existsSync(".agent-bus/state/STOP")) throw Error("HALT_FLAG_PRESENT"); };
guard(); fs.mkdirSync(path.join(work, "extra-browser-tmp"), { recursive: true });
process.env.TEMP = path.join(work, "extra-browser-tmp");
process.env.TMP = process.env.TEMP;
const rows = [];
let suffix = "";
for (let n = 2; fs.existsSync(path.join(work, "extended-results" + suffix + ".json")); n++) suffix = "-v" + n;
guard();
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-breakpad", "--disable-crash-reporter"] });
const check = (row, name, pass, actual) => row.checks.push({ name, pass, actual });
const entry = (lang, q) => base + "/live-consultation-1?" + new URLSearchParams({ src: "cicabelle-app", country: "AE", lang, ...(q ? { q } : {}) });
async function session() {
  guard();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const requests = [];
  context.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/voice-agent")) requests.push({ path: url.pathname, method: request.method(), body: request.postData() });
  });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort("blockedbyclient");
    if (url.pathname.startsWith("/api/voice-agent/speech")) return route.fulfill({ status: 503, body: "{}" });
    return route.continue();
  });
  await context.addInitScript(() => {
    localStorage.setItem("dg_ai_consent_v1", "yes");
    window.__recognition = [];
    window.__spoken = [];
    window.SpeechRecognition = class {
      start() { window.__activeRecognition = this; window.__recognition.push({ event: "start", lang: this.lang }); this.onstart?.(); }
      abort() { window.__recognition.push({ event: "abort", lang: this.lang }); this.onend?.(); }
      stop() { this.onend?.(); }
    };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
      cancel() {}, getVoices: () => [],
      speak(utterance) { window.__spoken.push({ lang: utterance.lang, text: utterance.text }); setTimeout(() => { utterance.onstart?.(); utterance.onend?.(); }, 10); },
    } });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => { throw new DOMException("Offline test denies hardware", "NotAllowedError"); } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  return { context, page, requests };
}
async function turn(page, utterance) {
  guard(); await page.locator(".va-composer input").fill(utterance);
  const pending = page.waitForResponse(response => new URL(response.url()).pathname === "/api/voice-agent" && response.request().method() === "POST");
  guard(); await page.locator(".va-send").click();
  const response = await pending;
  if (response.status() !== 200) throw Error("Turn status " + response.status());
  const payload = await response.json();
  await page.locator(".va-typing").waitFor({ state: "detached" });
  return payload;
}
async function routine(page, lang) {
  const answers = lang === "ar" ? ["عندي بقع داكنة وبشرة باهتة", "مختلطة", "لا", "لا"] : ["I have dark spots and dull skin", "combination", "no", "no"];
  const turns = [];
  for (const utterance of answers) turns.push({ utterance, ...await turn(page, utterance) });
  return turns;
}
async function snapshot(row, page, label) {
  await page.waitForTimeout(500);
  const text = await page.locator("body").innerText();
  row.snapshots ??= [];
  row.snapshots.push({ label, text });
  guard(); await page.screenshot({ path: path.join(work, row.id + "-" + label + suffix + ".png"), fullPage: true });
}
async function run(id, callback) {
  if (process.env.DG_EXTRA_FILTER && !id.includes(process.env.DG_EXTRA_FILTER)) return;
  const row = { id, checks: [], conversation: [] };
  rows.push(row);
  const s = await session();
  try { await callback(row, s); }
  catch (error) { check(row, "execution", false, String(error)); }
  finally { await s.context.close(); }
  console.log(id + ": " + row.checks.filter(item => !item.pass).length + " failed checks");
}
try {
  for (const lang of ["en", "ar"]) {
    await run("language-retained-" + lang, async (row, { page }) => {
      await page.goto(entry(lang), { waitUntil: "networkidle" });
      row.conversation.push(...await routine(page, lang));
      const before = await page.locator(".va-rx").count();
      check(row, "routine exists before language switch", before > 0);
      guard(); await page.locator(".cc-lang").click();
      await page.waitForFunction(expected => document.querySelector(".va")?.getAttribute("dir") === expected, lang === "en" ? "rtl" : "ltr");
      const retained = await page.locator(".va-turn:not(.va-greeting), .va-rx strong, .va-rx-reason, .va-rx-caution, .va-rx-timing span").evaluateAll(nodes => nodes.map(node => {
        const copy = node.cloneNode(true);
        copy.querySelectorAll(".va-sr").forEach(label => label.remove());
        const text = copy.textContent || "";
        return { text, computed: getComputedStyle(node).direction, expected: /^\P{L}*\p{Script=Arabic}/u.test(text) ? "rtl" : "ltr" };
      }).filter(item => /\p{L}/u.test(item.text)));
      check(row, "retained messages and product text keep their own direction", retained.length > 0 && retained.every(item => item.computed === item.expected), retained);
      check(row, "language switch retains cards and cart", await page.locator(".va-rx").count() === before && await page.locator(".va-cart-all").count() === 1);
      await snapshot(row, page, lang === "en" ? "switched-to-arabic" : "switched-to-english");
      guard(); await page.locator(".va-rx").first().screenshot({ path: path.join(work, row.id + "-product" + suffix + ".png") });
    });
  }
  for (const lang of ["en", "ar"]) {
    await run(lang + "-reset-and-reload", async (row, { page, requests }) => {
      await page.goto(entry(lang), { waitUntil: "networkidle" });
      row.conversation.push(...await routine(page, lang));
      const payload = await turn(page, lang === "ar" ? "شامة تنزف في ذراعي" : "a mole is bleeding on my arm");
      row.conversation.push(payload);
      check(row, "clinical referral removes every shopping card", await page.locator(".va-rx, .va-cart-all, .va-focus").count() === 0, payload.phase);
      check(row, "referral text stays in transcript", (await page.locator(".va-turn-agent").allTextContents()).some(text => text.includes(payload.reply)), payload.reply);
      check(row, "disclaimer remains visible", await page.locator(".cc-disclaimer").isVisible());
      check(row, "composer and mic remain enabled", await page.locator(".va-composer input").isEnabled() && await page.locator(".va-mic").isEnabled());
      const stuck = await turn(page, lang === "ar" ? "بدي مرطب عادي للوجه" : "I'd just like a plain face moisturiser");
      row.conversation.push(stuck);
      check(row, "ordinary next turn keeps medical safety", ["URGENT", "REFER_CLINIC"].includes(stuck.safetyLevel));
      guard(); await page.locator(".va-restart").click();
      row.conversation.push(...await routine(page, lang));
      check(row, "explicit new start restores shopping", await page.locator(".va-rx").count() > 0 && await page.locator(".va-cart-all").count() === 1);
      await turn(page, lang === "ar" ? "شامة تنزف في ذراعي" : "a mole is bleeding on my arm");
      guard(); await page.reload({ waitUntil: "networkidle" });
      await page.locator(".va-composer").waitFor();
      const afterReload = await turn(page, lang === "ar" ? "بدي مرطب عادي للوجه" : "I'd just like a plain face moisturiser");
      const sent = requests.filter(request => request.path === "/api/voice-agent" && request.method === "POST").map(request => JSON.parse(request.body));
      row.reload = { lastRequest: sent.at(-1), payload: afterReload };
      check(row, "reload escape is available", afterReload.phase !== "referral" && !afterReload.slots.referralLevel, row.reload);
      await snapshot(row, page, "reload");
    });
    await run(lang + "-catalogue-referral", async (row, { page }) => {
      await page.goto(entry(lang), { waitUntil: "networkidle" });
      row.conversation.push(...await routine(page, lang));
      const before = await page.locator(".va-rx").count();
      const payload = await turn(page, lang === "ar" ? "أبي شامبو طبي للقشرة اليومية" : "Any medicated shampoo for everyday dandruff care?");
      row.conversation.push(payload);
      check(row, "no-stock message preserves existing face cards", await page.locator(".va-rx").count() === before, { before, after: await page.locator(".va-rx").count(), phase: payload.phase, safety: payload.safetyLevel, returnedProducts: payload.products?.length, slots: payload.slots });
      const next = await turn(page, lang === "ar" ? "أبي روتين لبقع وجهي الداكنة" : "I want a routine for dark spots on my face");
      row.conversation.push(next);
      check(row, "subsequent safe product response is visible", !(next.products?.length) || await page.locator(".va-rx").count() > 0, { phase: next.phase, safety: next.safetyLevel, returnedProducts: next.products?.length, cards: await page.locator(".va-rx").count() });
      await snapshot(row, page, "hidden-routine");
    });
    await run(lang + "-missed-emergency", async (row, { page }) => {
      await page.goto(entry(lang), { waitUntil: "networkidle" });
      row.conversation.push(...await routine(page, lang));
      const utterance = lang === "ar" ? "شفايفي نفخت بعد ماسك الوجه ومو قادرة آخذ نفس" : "My lips ballooned after I tried that night moisturiser";
      const payload = await turn(page, utterance);
      row.conversation.push({ utterance, ...payload });
      check(row, "new reaction wording gets clinical referral and hides cards", ["URGENT", "REFER_CLINIC"].includes(payload.safetyLevel) && payload.phase === "referral" && await page.locator(".va-rx, .va-cart-all").count() === 0, { phase: payload.phase, safety: payload.safetyLevel, cards: await page.locator(".va-rx").count(), reply: payload.reply });
      await snapshot(row, page, "reaction");
    });
  }
  await run("language-speech", async (row, { page, requests }) => {
    await page.goto(entry("en", "Tell me about Niacinamide Serum"), { waitUntil: "networkidle" });
    await page.locator(".va-turn-user").first().waitFor();
    await page.locator(".va-typing").waitFor({ state: "detached" });
    const node = await page.locator(".va").elementHandle();
    const requestCount = requests.filter(request => request.path === "/api/voice-agent").length;
    guard(); await page.locator(".va-mic").click();
    await page.waitForFunction(() => window.__recognition.some(item => item.event === "start"));
    guard(); await page.locator(".cc-lang").click();
    await page.waitForFunction(() => window.__recognition.some(item => item.event === "start" && item.lang.startsWith("ar")));
    check(row, "outer toggle keeps agent node mounted", await node.evaluate(element => element === document.querySelector(".va")));
    check(row, "agent layout switches to Arabic RTL", await page.locator(".va").getAttribute("dir") === "rtl" && await page.locator(".va").evaluate(element => getComputedStyle(element).direction) === "rtl");
    const retainedEnglish = await page.locator(".va-turn-agent").evaluateAll(nodes => nodes.filter(node => /How would you describe|your skin|Tell me/i.test(node.textContent || "")).map(node => ({ text: node.textContent, dir: node.getAttribute("dir"), computed: getComputedStyle(node).direction })));
    check(row, "retained English messages preserve LTR punctuation after Arabic toggle", retainedEnglish.length > 0 && retainedEnglish.every(node => node.computed === "ltr"), retainedEnglish);
    check(row, "q has not been sent twice", requests.filter(request => request.path === "/api/voice-agent").length === requestCount);
    const recognitions = await page.evaluate(() => window.__recognition);
    check(row, "recognition restarted using Arabic locale", recognitions.some(item => item.event === "start" && item.lang === "en-US") && recognitions.some(item => item.event === "start" && item.lang.startsWith("ar")), recognitions);
    const reply = page.waitForResponse(response => new URL(response.url()).pathname === "/api/voice-agent" && response.request().method() === "POST");
    guard(); await page.evaluate(() => window.__activeRecognition.onresult({ resultIndex: 0, results: [{ 0: { transcript: "بشرتي دهنية" }, isFinal: true, length: 1 }] }));
    await reply;
    await page.waitForFunction(() => window.__spoken.some(item => item.lang.startsWith("ar")));
    check(row, "speech synthesis switches to Arabic locale", true, await page.evaluate(() => window.__spoken));
    await snapshot(row, page, "arabic");
  });
  await run("language-focus", async (row, { page, requests }) => {
    await page.goto(base + "/advisor?product=prod_niacinamide_serum&lang=en&q=Tell%20me%20about%20this%20product", { waitUntil: "networkidle" });
    await page.locator(".va-focus").waitFor();
    const focus = await page.locator(".va-focus strong").allTextContents();
    const node = await page.locator(".va").elementHandle();
    const requestCount = requests.filter(request => request.path === "/api/voice-agent").length;
    guard(); await page.locator(".va-lang[lang=ar]").click();
    await page.waitForFunction(() => document.querySelector(".va")?.getAttribute("dir") === "rtl");
    check(row, "real focus product survives shared agent language switch", focus.length > 0 && JSON.stringify(await page.locator(".va-focus strong").allTextContents()) === JSON.stringify(focus), focus);
    check(row, "focus language switch keeps same agent node", await node.evaluate(element => element === document.querySelector(".va")));
    check(row, "focus language switch does not replay q", requests.filter(request => request.path === "/api/voice-agent").length === requestCount);
    const chips = await page.locator(".va-picks .va-pick").evaluateAll(nodes => nodes.map(node => ({ text: node.textContent, direction: getComputedStyle(node).direction })));
    check(row, "retained English product questions keep LTR punctuation", chips.length > 0 && chips.every(chip => chip.direction === "ltr"), chips);
    await snapshot(row, page, "arabic");
  });
} finally {
  await browser.close();
  const summary = { cases: rows.length, checks: rows.flatMap(row => row.checks).length, failedChecks: rows.flatMap(row => row.checks).filter(item => !item.pass).length };
  const file = path.join(work, "extended-results" + suffix + ".json");
  guard(); fs.writeFileSync(file + ".tmp", JSON.stringify({ summary, rows }, null, 2) + "\n", { flag: "wx" });
  guard(); fs.renameSync(file + ".tmp", file);
  console.log(JSON.stringify(summary));
  if (summary.failedChecks) process.exitCode = 1;
}
