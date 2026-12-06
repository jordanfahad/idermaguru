import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/voice-agent/route";
import * as llm from "../src/services/llm/provider";

beforeEach(() => {
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("TENANT_DATABASE_URL", "");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Offline reader test"); }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const settled = { mainConcern: "dark spots", skinType: "oily", bodyArea: "face",
  pregnantOrBreastfeeding: false, allergies: [], gaveRoutine: true };
async function ask(utterance: string, slots: Record<string, unknown> = {}) {
  const response = await POST(new Request("http://localhost/api/voice-agent", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ utterance, slots }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}
function reader() {
  const provider = llm.getLLMProvider();
  const read = vi.spyOn(provider, "readAnswer").mockResolvedValue({ makesSense: true, onTopic: true, needsClinician: true });
  vi.spyOn(llm, "getLLMProvider").mockReturnValue(provider);
  return read;
}
describe("existing model reader coverage", () => {
  it.each(["", "I have dark spots", "my skin is puzzling"])("adds no reader call on an opening: %s", async utterance => {
    const read = reader();
    await ask(utterance);
    expect(read).not.toHaveBeenCalled();
  });
  it("leaves ordinary intake answers alone but reads answers that increment misses", async () => {
    const read = reader();
    await ask("oily", { mainConcern: "dark spots", askedSkinType: true });
    expect(read).not.toHaveBeenCalled();
    const payload = await ask("my skin is puzzling", { mainConcern: "dark spots", askedSkinType: true });
    expect(payload).toMatchObject({ phase: "referral", products: [], safetyLevel: "REFER_CLINIC" });
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("reads free text appended to the concern while a safety question is open", async () => {
    const read = reader();
    const payload = await ask("my skin grows tiny little horns", { mainConcern: "dark spots", askedPregnancy: true });
    expect(payload.phase).toBe("referral");
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("honours and retains the reader's concern on a repeated unchanged adjustment", async () => {
    const read = reader();
    const first = await ask("make it stronger", settled);
    expect(first.phase).toBe("result");
    expect(read).not.toHaveBeenCalled();
    const repeated = await ask("make it stronger", first.slots);
    expect(read).toHaveBeenCalledTimes(1);
    expect(repeated).toMatchObject({ phase: "referral", products: [], safetyLevel: "REFER_CLINIC",
      slots: { referralLevel: "REFER_CLINIC" } });
    const later = await ask("swap the serum", repeated.slots);
    expect(later).toMatchObject({ phase: "referral", products: [], safetyLevel: "REFER_CLINIC" });
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("does not call the reader for a raw emergency", async () => {
    const read = reader();
    const payload = await ask("my throat feels tight after that serum", settled);
    expect(payload).toMatchObject({ phase: "referral", products: [], safetyLevel: "URGENT" });
    expect(read).not.toHaveBeenCalled();
  });
});
