import { chromium } from 'playwright';
import { existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';

const base = process.env.DG_BASE || 'http://127.0.0.1:3107';
const work = resolve('.agent-bus/work', process.env.DG_TASK_ID || 'dg-fixes-20261121');
const guard = () => { if (existsSync('.agent-bus/state/STOP')) throw Error('HALT_FLAG_PRESENT'); };
guard(); mkdirSync(`${work}/browser-tmp`, { recursive: true });
process.env.TEMP = `${work}/browser-tmp`;
process.env.TMP = `${work}/browser-tmp`;
const rows = [];
const check = (row, name, pass, actual) => row.checks.push({ name, pass, actual });
let version = '';
for (let n = 2; existsSync(`${work}/browser-results${version}.json`); n++) version = `-v${n}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-breakpad', '--disable-crash-reporter'] });

async function session(consented) {
  guard();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', serviceWorkers: 'block' });
  const requests = [];
  context.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/voice-agent')) requests.push({ path: url.pathname, method: request.method(), body: request.postData() });
  });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort('blockedbyclient');
    if (url.pathname.startsWith('/api/voice-agent/speech')) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Offline speech test"}' });
    return route.continue();
  });
  await context.addInitScript(({ consented }) => {
    if (consented) localStorage.setItem('dg_ai_consent_v1', 'yes');
    window.__mediaCalls = [];
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async constraints => {
      window.__mediaCalls.push(constraints);
      throw new DOMException('Offline test denies media', 'NotAllowedError');
    } });
  }, { consented });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  return { context, page, requests };
}
function url(language, q) {
  return `${base}/live-consultation-1?${new URLSearchParams({ src: 'cicabelle-app', country: 'AE', lang: language, ...(q ? { q } : {}) })}`;
}
async function turn(page, utterance) {
  guard(); await page.locator('.va-composer input').fill(utterance);
  const pending = page.waitForResponse(response => new URL(response.url()).pathname === '/api/voice-agent' && response.request().method() === 'POST');
  guard(); await page.locator('.va-send').click();
  const response = await pending;
  if (response.status() !== 200) throw Error(`Unexpected turn status ${response.status()}`);
  const payload = await response.json();
  await page.locator('.va-typing').waitFor({ state: 'detached' });
  return payload;
}
async function snapshot(row, page, label) {
  await page.waitForTimeout(450);
  const text = await page.locator('body').innerText();
  const attrs = await page.locator('[aria-label], [title], img[alt], meta[name="description"], title').evaluateAll(nodes => nodes.map(node => ({
    tag: node.tagName, label: node.getAttribute('aria-label'), title: node.getAttribute('title'), alt: node.getAttribute('alt'),
    content: node.getAttribute('content'), text: node.tagName === 'TITLE' ? node.textContent : undefined,
  })));
  row.snapshots ??= [];
  row.snapshots.push({ label, text, attrs });
  guard(); await page.screenshot({ path: `${work}/${row.id}-${label}${version}.png`, fullPage: true });
}

try {
  for (const language of ['en', 'ar']) {
    const row = { id: `${language}-q-language-toggle`, checks: [] };
    rows.push(row);
    const s = await session(false);
    try {
      const q = language === 'ar' ? 'هل هذا السيروم مناسب للبشرة الدهنية؟' : 'Is this serum good for oily skin';
      await s.page.goto(url(language, q), { waitUntil: 'networkidle' });
      await s.page.locator('.cc-consent').waitFor();
      await s.page.waitForTimeout(1400);
      check(row, 'fresh q has no agent, composer, mic or camera', await s.page.locator('.va, .va-mic, .va-tool, .va-composer').count() === 0);
      check(row, 'fresh q sends no AI requests', s.requests.length === 0, [...s.requests]);
      check(row, 'fresh q requests no media', (await s.page.evaluate(() => window.__mediaCalls)).length === 0);
      guard(); await s.page.locator('.cc-lang').click();
      await s.page.waitForTimeout(400);
      check(row, 'pre-consent language toggle remains gated', s.requests.length === 0 && await s.page.locator('.va').count() === 0);
      guard(); await s.page.locator('.cc-lang').click();
      const answer = s.page.waitForResponse(response => new URL(response.url()).pathname === '/api/voice-agent' && response.request().method() === 'POST');
      guard(); await s.page.locator('.cc-consent-yes').click();
      await answer;
      await s.page.locator('.va-turn-user').first().waitFor();
      await s.page.locator('.va-typing').waitFor({ state: 'detached' });
      await turn(s.page, language === 'ar' ? 'دهنية' : 'oily');
      const before = await s.page.locator('.va-turn-user').allTextContents();
      const turnCount = () => s.requests.filter(request => request.path === '/api/voice-agent' && request.method === 'POST').length;
      const requestsBeforeToggle = turnCount();
      guard(); await s.page.locator('.cc-lang').click();
      await s.page.waitForTimeout(1000);
      await s.page.locator('.va-turn-user').first().waitFor();
      await s.page.locator('.va-typing').waitFor({ state: 'detached' });
      const after = await s.page.locator('.va-turn-user').allTextContents();
      const sent = s.requests.filter(request => request.path === '/api/voice-agent' && request.method === 'POST').map(request => JSON.parse(request.body));
      check(row, 'language toggle sends q only once overall', sent.filter(body => body.utterance === q).length === 1, sent);
      check(row, 'language toggle retains the existing conversation', after.length === before.length, { before, after });
      check(row, 'language toggle sends no new chat turn', turnCount() === requestsBeforeToggle);
      check(row, 'page and agent use the selected language', await s.page.locator('.va').getAttribute('dir') === (language === 'en' ? 'rtl' : 'ltr'));
      guard(); await s.page.locator('.cc-lang').click();
      await s.page.waitForTimeout(500);
      check(row, 'second toggle also sends no new chat turn', turnCount() === requestsBeforeToggle);
      check(row, 'language toggle retains consent', await s.page.evaluate(() => localStorage.getItem('dg_ai_consent_v1')) === 'yes' && await s.page.locator('.cc-consent').count() === 0);
      check(row, 'language toggle never requests media', (await s.page.evaluate(() => window.__mediaCalls)).length === 0);
      await snapshot(row, s.page, 'after-toggle');
    } catch (error) { check(row, 'execution', false, String(error)); }
    finally { await s.context.close(); }
    console.log(`${row.id}: ${row.checks.filter(c => !c.pass).length} failed checks`);
  }
  for (const language of ['en', 'ar']) {
    const row = { id: `${language}-routine-referral`, checks: [], conversation: [] };
    rows.push(row);
    const s = await session(true);
    try {
      await s.page.goto(url(language), { waitUntil: 'networkidle' });
      await s.page.locator('.va-composer').waitFor();
      const answers = language === 'ar' ? ['عندي بقع داكنة وبشرة باهتة', 'مختلطة', 'لا', 'لا'] : ['I have dark spots and dull skin', 'combination', 'no', 'no'];
      for (const utterance of answers) row.conversation.push({ utterance, ...await turn(s.page, utterance) });
      await s.page.locator('.va-rx').first().waitFor();
      const before = await s.page.locator('.va-rx').count();
      check(row, 'routine exists before red flag', before > 0, before);
      const utterance = language === 'ar' ? 'شامة في ذراعي تغير شكلها وتنزف' : 'a mole on my arm changed shape and bleeds';
      const payload = await turn(s.page, utterance);
      row.conversation.push({ utterance, ...payload });
      check(row, 'API refers with zero products', payload.phase === 'referral' && payload.products.length === 0, { phase: payload.phase, products: payload.products.length });
      check(row, 'referral removes purchaseable routine cards', await s.page.locator('.va-rx, .va-cart-all, .va-focus').count() === 0, {
        cards: await s.page.locator('.va-rx').count(), cartLinks: await s.page.locator('.va-cart-all').count(),
      });
      await snapshot(row, s.page, 'referral');
      guard(); await s.page.locator('.cc-lang').click();
      await s.page.waitForTimeout(400);
      check(row, 'language toggle after referral keeps shopping hidden', await s.page.locator('.va-rx, .va-cart-all, .va-focus').count() === 0);
      const next = await turn(s.page, language === 'ar' ? 'ابي روتين اقوى' : 'make it stronger');
      row.conversation.push({ utterance: language === 'ar' ? 'ابي روتين اقوى' : 'make it stronger', ...next });
      check(row, 'next turn retains the red flag', next.phase === 'referral' && next.products.length === 0, { phase: next.phase, products: next.products.length, reply: next.reply });
      await snapshot(row, s.page, 'next-turn');
      guard(); await s.page.locator('.va-restart').click();
      for (const answer of answers) row.conversation.push({ utterance: answer, ...await turn(s.page, answer) });
      check(row, 'new routine restores shopping', await s.page.locator('.va-rx').count() > 0 && await s.page.locator('.va-cart-all').count() === 1);
      await snapshot(row, s.page, 'new-routine');
    } catch (error) { check(row, 'execution', false, String(error)); }
    finally { await s.context.close(); }
    console.log(`${row.id}: ${row.checks.filter(c => !c.pass).length} failed checks`);
  }
} finally {
  await browser.close();
  const summary = { cases: rows.length, checks: rows.flatMap(row => row.checks).length, failedChecks: rows.flatMap(row => row.checks).filter(check => !check.pass).length };
  guard(); writeFileSync(`${work}/browser-results${version}.json.tmp`, JSON.stringify({ summary, rows }, null, 2) + '\n');
  guard(); renameSync(`${work}/browser-results${version}.json.tmp`, `${work}/browser-results${version}.json`);
  console.log(JSON.stringify(summary));
  if (summary.failedChecks) process.exitCode = 1;
}
