// node --require preload.cjs: send every https://api.openai.com call to the local strict mock.
// MOCK_OPENAI_PORT selects the mock. Any other outbound fetch is recorded to OUTBOUND_LOG (if set) and passed through.
const fs = require("fs");
const port = process.env.MOCK_OPENAI_PORT || "4010";
const outLog = process.env.OUTBOUND_LOG;
const orig = globalThis.fetch;
globalThis.fetch = function patchedFetch(input, init) {
  let url = typeof input === "string" ? input : input instanceof URL ? input.href : input && input.url;
  if (typeof url === "string" && url.startsWith("https://api.openai.com/")) {
    const target = url.replace("https://api.openai.com/", `http://127.0.0.1:${port}/`);
    if (typeof input === "string" || input instanceof URL) return orig.call(this, target, init);
    return orig.call(this, new Request(target, input), init);
  }
  if (outLog && typeof url === "string" && !url.startsWith("http://127.0.0.1") && !url.startsWith("http://localhost")) {
    try { fs.appendFileSync(outLog, JSON.stringify({ t: new Date().toISOString(), url: url.split("?")[0] }) + "\n"); } catch {}
  }
  return orig.call(this, input, init);
};
