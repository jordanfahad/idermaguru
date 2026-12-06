// Strict fake OpenAI API for Derma Guru QA. node mock-openai.cjs <port> <logFile>
// 2026-12-06 rev2 after docs check: max_tokens rejected only for o-series (docs); gpt-realtime-2.1-mini not on /audio/speech; more live ids; effort "max".
// Rejects requests the way the real API does for the post-retirement world (after 14 Jan 2027):
//  - retired ids 404, unknown ids 404
//  - reasoning models (gpt-5*, gpt-6*, o*): max_tokens -> 400; temperature without reasoning_effort "none" -> 400;
//    reasoning_effort "none" on a model that does not support it (Sol) -> 400
//  - response_format json_object without the word "json" in messages -> 400
// Fault injection: POST /__mode {"mode":"ok|http400|http401|http403|http404|http429|http500|http503|hang|truncated|refusal|empty|nonjson|badjson|missingkeys|slow","route":"chat|vision|speech|transcribe|all","count":N}
// GET /__log returns recorded requests (bodies with images elided).
const http = require("http");
const fs = require("fs");
const port = Number(process.argv[2] || 4010);
const logFile = process.argv[3] || "mock-requests.jsonl";
const CURRENT = new Set(["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6-sol", "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.6-sol", "gpt-6-astra", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-5.2", "gpt-5.4", "gpt-5.4-mini", "gpt-5.5"]);
const NONE_OK = new Set(["gpt-6-luna", "gpt-6.1-terra", "gpt-6-sol", "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.6-sol"]);
const AUDIO_CURRENT = { speech: new Set([]), transcribe: new Set(["gpt-transcribe"]) };
// Audio still alive until 6 Jan / 26 Feb; set MOCK_AUDIO_RETIRED=1 to simulate after those dates.
const AUDIO_LEGACY = { speech: new Set(["gpt-4o-mini-tts", "tts-1", "tts-1-hd"]), transcribe: new Set(["gpt-4o-mini-transcribe", "gpt-4o-transcribe", "whisper-1"]) };
let mode = { mode: "ok", route: "all", count: Infinity };
const log = (o) => fs.appendFileSync(logFile, JSON.stringify({ t: new Date().toISOString(), ...o }) + "\n");
const err = (res, status, type, message, param) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify({ error: { message, type, param: param || null, code: type } })); };
const tinyMp3 = Buffer.from("SUQzAwAAAAAAJlRQRTEAAAAcAAAAU291bmRKYXkuY29tIFNvdW5kIEVmZmVjdHMA//uSwAAAAAABLBQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "base64");

function faultFor(route) {
  if (mode.mode === "ok") return null;
  if (mode.route !== "all" && mode.route !== route) return null;
  if (mode.count <= 0) return null;
  mode.count -= 1;
  return mode.mode;
}
function reasoningFamily(m) { return /^(?:gpt-(?:5|6)(?:[.-]|$)|o\d(?:-|$))/.test(m); }

function validateChat(body, route) {
  const m = String(body.model || "");
  if (!CURRENT.has(m)) return [404, "model_not_found", `The model \`${m}\` does not exist or you do not have access to it.`, "model"];
  if (reasoningFamily(m)) {
    if ("max_tokens" in body && /^o\d/.test(m)) return [400, "unsupported_parameter", "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", "max_tokens"];
    const eff = body.reasoning_effort;
    if (eff === "none" && !NONE_OK.has(m)) return [400, "unsupported_value", "Unsupported value: 'reasoning_effort' does not support 'none' with this model.", "reasoning_effort"];
    if ("temperature" in body && eff !== "none" && body.temperature !== 1) return [400, "unsupported_value", "Unsupported value: 'temperature' is only supported when reasoning_effort is none.", "temperature"];
    if (eff !== undefined && !["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(eff)) return [400, "invalid_value", "bad reasoning_effort", "reasoning_effort"];
  }
  if (body.response_format && body.response_format.type === "json_object") {
    const all = JSON.stringify(body.messages || []);
    if (!/json/i.test(all)) return [400, "invalid_request_error", "'messages' must contain the word 'json' in some form, to use 'response_format' of type 'json_object'.", "messages"];
  }
  if (!Array.isArray(body.messages) || !body.messages.length) return [400, "invalid_request_error", "messages required", "messages"];
  if (route === "vision" && !JSON.stringify(body.messages).includes("image_url")) return [400, "invalid_request_error", "vision without image", "messages"];
  return null;
}

function chatContent(body) {
  const sys = (body.messages || []).filter((x) => x.role === "system").map((x) => typeof x.content === "string" ? x.content : JSON.stringify(x.content)).join("\n");
  const user = (body.messages || []).filter((x) => x.role === "user").map((x) => typeof x.content === "string" ? x.content : JSON.stringify(x.content)).join("\n");
  const json = body.response_format && body.response_format.type === "json_object";
  if (json && /makesSense/.test(sys)) {
    const clinician = /MOCK_CLINICIAN|bleeding|نزيف/i.test(user);
    return JSON.stringify({ makesSense: true, onTopic: true, needsClinician: clinician, value: null });
  }
  if (json && /"subject"/.test(sys)) {
    if (/MOCK_NOTSKIN/.test(user)) return JSON.stringify({ subject: "not-skin", shows: "a computer keyboard", usable: true, needsContext: false, refer: false, observations: [], skinType: "unknown", concerns: [] });
    return JSON.stringify({ subject: "face", shows: "", usable: true, needsContext: false, refer: false, observations: ["shine across the forehead and nose"], skinType: "oily", concerns: ["oiliness"] });
  }
  if (json) return JSON.stringify({ mainConcern: "oiliness", skinType: "oily" });
  // Plain text: localise / free chat. Return the last user text unchanged so UI stays readable.
  const last = (body.messages || []).filter((x) => x.role === "user").slice(-1)[0];
  const t = last && typeof last.content === "string" ? last.content : "OK";
  return t.length > 2000 ? t.slice(0, 2000) : t;
}

function sendChat(res, body, fault) {
  const content = chatContent(body);
  let choice = { index: 0, finish_reason: "stop", message: { role: "assistant", content } };
  if (fault === "truncated") choice = { index: 0, finish_reason: "length", message: { role: "assistant", content: content.slice(0, Math.max(1, Math.floor(content.length / 3))) } };
  if (fault === "refusal") choice = { index: 0, finish_reason: "stop", message: { role: "assistant", content: null, refusal: "I can't help with that." } };
  if (fault === "empty") choice = { index: 0, finish_reason: "stop", message: { role: "assistant", content: "" } };
  if (fault === "badjson") choice = { index: 0, finish_reason: "stop", message: { role: "assistant", content: "Sure! Here is your answer: not json" } };
  if (fault === "missingkeys") choice = { index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ hello: "world" }) } };
  if (fault === "nonjson") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<html>gateway</html>"); }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "chatcmpl-mock", object: "chat.completion", model: body.model, choices: [choice], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    const url = req.url || "";
    if (url === "/__mode" && req.method === "POST") { mode = { mode: "ok", route: "all", count: Infinity, ...JSON.parse(raw.toString() || "{}") }; if (mode.count === null || mode.count === undefined) mode.count = Infinity; res.end(JSON.stringify(mode)); return; }
    if (url === "/__log") { res.writeHead(200, { "content-type": "application/json" }); res.end(fs.existsSync(logFile) ? "[" + fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).join(",") + "]" : "[]"); return; }
    if (url === "/__reset") { try { fs.unlinkSync(logFile); } catch {} mode = { mode: "ok", route: "all", count: Infinity }; res.end("{}"); return; }
    let route = "other";
    if (url.endsWith("/chat/completions")) route = "chat";
    if (url.endsWith("/audio/speech")) route = "speech";
    if (url.endsWith("/audio/transcriptions")) route = "transcribe";
    let body = {};
    if (route === "chat" || route === "speech") { try { body = JSON.parse(raw.toString()); } catch { return err(res, 400, "invalid_json", "bad json"); } }
    if (route === "chat" && JSON.stringify(body.messages || []).includes("image_url")) route = "vision";
    if (route === "transcribe") {
      const s = raw.toString("latin1");
      const field = (n) => { const m = s.match(new RegExp(`name="${n.replace(/[[\]]/g, "\\$&")}"\\r\\n\\r\\n([^\\r]*)`)); return m ? m[1] : undefined; };
      body = { model: field("model"), language: field("language"), "languages[]": field("languages[]"), response_format: field("response_format"), fileBytes: raw.length };
    }
    const auth = req.headers.authorization || "";
    const rec = { route, path: url, auth: auth ? auth.slice(0, 12) + "…" : "", body: JSON.parse(JSON.stringify(body, (k, v) => (k === "url" && typeof v === "string" && v.startsWith("data:") ? `data:…(${v.length})` : v))) };
    const fault = faultFor(route);
    rec.fault = fault;
    log(rec);
    if (!auth.startsWith("Bearer ") || auth === "Bearer undefined") return err(res, 401, "invalid_api_key", "Incorrect API key provided");
    const httpFault = fault && fault.match(/^http(\d{3})$/);
    if (httpFault) return err(res, Number(httpFault[1]), "mock_fault", "MOCK UPSTREAM ERROR BODY ECHO: " + JSON.stringify(body).slice(0, 300));
    if (fault === "hang") return; // never answer
    const go = () => {
      if (route === "chat" || route === "vision") {
        const bad = validateChat(body, route);
        if (bad) return err(res, bad[0], bad[1], bad[2], bad[3]);
        return sendChat(res, body, fault);
      }
      if (route === "speech") {
        const m = String(body.model || "");
        const ok = AUDIO_CURRENT.speech.has(m) || (!process.env.MOCK_AUDIO_RETIRED && AUDIO_LEGACY.speech.has(m));
        if (!ok) return err(res, 404, "model_not_found", `The model \`${m}\` does not exist`, "model");
        if (!body.input) return err(res, 400, "invalid_request_error", "input required", "input");
        res.writeHead(200, { "content-type": "audio/mpeg" });
        return res.end(tinyMp3);
      }
      if (route === "transcribe") {
        const m = String(body.model || "");
        const ok = AUDIO_CURRENT.transcribe.has(m) || (!process.env.MOCK_AUDIO_RETIRED && AUDIO_LEGACY.transcribe.has(m));
        if (!ok) return err(res, 404, "model_not_found", `The model \`${m}\` does not exist`, "model");
        if (m === "gpt-transcribe" && body.language !== undefined) return err(res, 400, "unsupported_parameter", "Use languages[] with gpt-transcribe", "language");
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ text: process.env.MOCK_STT_TEXT || "my skin is oily" }));
      }
      return err(res, 404, "not_found", "unknown route " + url);
    };
    if (fault === "slow") setTimeout(go, 20000); else go();
  });
});
server.listen(port, "127.0.0.1", () => console.log(`mock-openai listening on ${port}`));
