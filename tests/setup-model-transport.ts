import { conversationLanguage } from "../src/services/language";
import { vi } from "vitest";
// Existing deterministic behavior tests isolate the new transport boundary.
// The model-gate suite explicitly unmocks these and exercises the real HTTP adapter.
vi.mock("@/services/product-safety", async importOriginal => ({
  ...await importOriginal<typeof import("../src/services/product-safety")>(),
  startProductSafety: () => ({ result: Promise.resolve({ kind: "pass" as const }), cancel: () => {} }),
}));
vi.mock("@/services/inbound-translation", async importOriginal => ({
  ...await importOriginal<typeof import("../src/services/inbound-translation")>(),
  readInboundTurn: async (text: string, previous?: string, seeded?: boolean) => ({ text, language: seeded ? previous ?? "en" : conversationLanguage(text, previous) }),
  translateInbound: async (text: string) => text,
}));
