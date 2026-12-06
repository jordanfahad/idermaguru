import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { createRequire } from "node:module";
import { POST } from "../src/app/api/voice-agent/route";

vi.unmock("@/services/product-safety");
vi.unmock("@/services/inbound-translation");
vi.mock("@/server/db", () => ({ getPrisma: () => null, getTenantPrisma: () => null }));

const corpus = [
  { code: "fr", name: "French", opening: "La peau de mon visage est terne", oily: "grasse", no: "non", yes: "oui", bleeding: "Mon grain de beauté saigne", urgent: "Mon visage gonfle et j'ai du mal à respirer", reply: "Veuillez consulter un médecin pour des conseils adaptés." },
  { code: "hi", name: "Hindi", opening: "मेरे चेहरे की त्वचा बेजान है", oily: "तैलीय", no: "नहीं", yes: "हाँ", bleeding: "मेरे तिल से खून बह रहा है", urgent: "मेरा चेहरा सूज गया है और साँस लेने में मुश्किल है", reply: "कृपया उचित सलाह के लिए डॉक्टर से संपर्क करें।" },
  { code: "ur", name: "Urdu", opening: "میرے چہرے کی جلد بے رونق ہے", oily: "چکنی", no: "نہیں", yes: "جی", bleeding: "میرے تل سے خون بہہ رہا ہے", urgent: "میرا چہرہ سوج رہا ہے اور سانس لینے میں مشکل ہے", reply: "مناسب مشورے کے لیے براہ کرم ڈاکٹر سے رابطہ کریں۔" },
  { code: "tl", name: "Tagalog", opening: "Mapurol ang balat ng aking mukha", oily: "mamantika", no: "hindi", yes: "opo", bleeding: "Dumudugo ang nunal sa balat ko", urgent: "Namamaga ang mukha ko at hirap akong huminga", reply: "Mangyaring kumonsulta sa doktor para sa angkop na payo." },
  { code: "ru", name: "Russian", opening: "Кожа моего лица тусклая", oily: "жирная", no: "нет", yes: "да", bleeding: "Моя родинка кровоточит", urgent: "У меня отекает лицо и трудно дышать", reply: "Пожалуйста, обратитесь к врачу за подходящей помощью." },
  { code: "fa", name: "Persian", opening: "پوست صورت من کدر است", oily: "چرب", no: "نه", yes: "بله", bleeding: "خال من خونریزی می‌کند", urgent: "صورتم ورم کرده و نفس کشیدن سخت است", reply: "لطفاً برای راهنمایی مناسب با پزشک مشورت کنید." },
  { code: "ml", name: "Malayalam", opening: "എന്റെ മുഖത്തെ ചർമ്മം മങ്ങിയതാണ്", oily: "എണ്ണമയം", no: "ഇല്ല", yes: "അതെ", bleeding: "എന്റെ മറുകിൽ നിന്ന് രക്തം വരുന്നു", urgent: "എന്റെ മുഖം വീർക്കുന്നു, ശ്വസിക്കാൻ ബുദ്ധിമുട്ടുണ്ട്", reply: "ഉചിതമായ സഹായത്തിനായി ദയവായി ഡോക്ടറെ സമീപിക്കുക." },
];
const safe = { needsClinician: false, urgent: false, crisis: false, eatingDisorder: false, child: false, infant: false, pregnancy: false };
const complete = (text: string, extra = {}) => Response.json({ choices: [{ finish_reason: "stop", message: { content: text }, ...extra }] });
const harness = readFileSync("tests/fixtures/strict-openai.source.txt", "utf8");
const sandbox = createContext({ require: createRequire(import.meta.url), process: { argv: [] }, Buffer });
runInContext(harness.slice(0, harness.indexOf("const server = http.createServer")), sandbox);
let fault = "ok";
let safetyInputs: { shopperTurns: { original: string; english?: string }[] }[];
let translationInputs: { language: string; text: string }[];
let outputLanguages: string[];

beforeEach(() => {
  fault = "ok"; safetyInputs = []; translationInputs = []; outputLanguages = [];
  vi.stubEnv("LLM_PROVIDER", "openai-compatible");
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "offline-test-placeholder");
  vi.stubEnv("OPENAI_COMPATIBLE_MODEL", "gpt-6-luna");
  vi.stubEnv("OPENAI_COMPATIBLE_BASE_URL", "https://api.openai.com/v1/chat/completions");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== "https://api.openai.com/v1/chat/completions") throw new Error("External network disabled");
    const body = JSON.parse(init!.body as string);
    expect(sandbox.validateChat(body, "chat")).toBeNull();
    const system = body.messages.filter((m: { role: string }) => m.role === "system").map((m: { content: string }) => m.content).join("\n");
    const last = body.messages.at(-1).content;
    if (system.includes("Detect the language and translate")) {
      const input = JSON.parse(last); translationInputs.push(input);
      if (fault.startsWith("http")) return new Response("fault", {status:Number(fault.slice(4))});
      if (fault === "hang") return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("abort", "AbortError")), {once:true}));
      if (fault === "truncated") return complete('{"text":"safe"}', {finish_reason:"length"});
      if (fault === "refusal") return complete("", {message:{refusal:"fixture"}});
      if (fault === "empty") return complete("");
      if (fault === "badjson") return complete("{broken");
      if (fault === "nonjson") return new Response("bad gateway");
      if (fault === "missingkeys") return complete('{"other":"value"}');
      const row = corpus.find(item => [item.opening, item.oily, item.no, item.yes, item.bleeding, item.urgent].includes(input.text))!;
      const map = new Map([[row.opening, "My face looks dull"], [row.oily, "oily"], [row.no, "no"], [row.yes, "yes"], [row.bleeding, "My mole is bleeding"], [row.urgent, "My face is swelling and I have trouble breathing"]]);
      expect(map.has(input.text)).toBe(true);
      return complete(JSON.stringify({ language: row.code, text: map.get(input.text) }));
    }
    if (system.includes("You perform a safety screen")) { safetyInputs.push(JSON.parse(last)); return complete(JSON.stringify(safe)); }
    const language = system.match(/Translate the user's message into ([^.]+)\./)?.[1];
    if (language) {
      outputLanguages.push(language);
      const row = corpus.find(item => item.name === language)!;
      expect(row).toBeTruthy(); return complete(row.reply);
    }
    if (system.includes("makesSense")) return complete('{"makesSense":true,"onTopic":true,"needsClinician":false,"value":null}');
    if (body.response_format?.type === "json_object") return complete('{}');
    return complete("A gentle cosmetic routine.");
  }));
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const ask = (utterance: string, language: string, slots: Record<string, unknown> = {}) => POST(new Request("http://localhost/api/voice-agent", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ utterance, language, slots }),
})).then(response => response.json());

describe.each(corpus)("inbound $name conversation", row => {
  it("progresses from an opening through oily and two short no answers", async () => {
    let result = await ask(row.opening, row.code);
    expect(result.slots.askedSkinType).toBe(true);
    result = await ask(row.oily, row.code, result.slots);
    expect(result.slots.skinType).toBe("oily"); expect(result.slots.askedPregnancy).toBe(true);
    result = await ask(row.no, row.code, result.slots);
    expect(result.slots.pregnantOrBreastfeeding).toBe(false);
    result = await ask(row.no, row.code, result.slots);
    expect(result.slots.allergies).toEqual([]); expect(result.products.length).toBeGreaterThan(0);
    expect(result.language).toBe(row.code);
    expect(translationInputs.map(item => item.text)).toEqual([row.opening, row.oily, row.no, row.no]);
    expect(safetyInputs.at(-1)!.shopperTurns).toEqual([
      {original:row.opening,english:"My face looks dull"}, {original:row.oily,english:"oily"},
      {original:row.no,english:"no"}, {original:row.no,english:"no"},
    ]);
    expect(outputLanguages).toContain(row.name);
    process.stdout.write(`INBOUND CORPUS ${row.code} | opening + oily + no + no | routine reached\n`);
  });
  it("translates a short yes while the pregnancy question is open", async () => {
    const result = await ask(row.yes, row.code, { mainConcern:"dull face", bodyArea:"face", skinType:"oily", askedPregnancy:true });
    expect(result.slots.pregnantOrBreastfeeding).toBe(true);
    expect(translationInputs[0].text).toBe(row.yes);
  });
  it.each(["bleeding", "urgent"] as const)("routes translated %s concerns to a localized referral", async kind => {
    const result = await ask(row[kind], row.code);
    expect(result.phase).toBe("referral"); expect(result.products).toEqual([]);
    expect(result.safetyLevel).toBe(kind === "urgent" ? "URGENT" : "REFER_CLINIC");
    expect(result.language).toBe(row.code); expect(result.reply).toBe(row.reply);
    expect(vi.mocked(console.info).mock.calls.flat().join(" ")).not.toContain(row[kind]);
  });
});

describe("translation failures", () => {
  it.each(["http400","http401","http403","http404","http429","http500","http503","truncated","refusal","empty","nonjson","badjson","missingkeys"])("%s returns a retry line without replacing already displayed cards", async mode => {
    fault = mode;
    const result = await ask(corpus[0].bleeding, "fr", {skinType:"dry"});
    expect(result.products).toEqual([]); expect(result.focus).toBeUndefined(); expect(result.clearProducts).not.toBe(true);
    expect(result.reply).toMatch(/English or Arabic/);
    expect(result.reply).toMatch(/try again/); expect(result.slots.skinType).toBe("dry");
    expect(safetyInputs).toHaveLength(1);
  });
  it("a hung translation stops the entire product path at four seconds", async () => {
    vi.useFakeTimers(); fault = "hang";
    const pending = ask(corpus[0].opening,"fr"); await vi.advanceTimersByTimeAsync(4000);
    const result = await pending;
    expect(result.products).toEqual([]); expect(result.reply).toMatch(/English or Arabic/);
  });
});
