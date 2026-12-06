import { vi } from "vitest";
// Existing deterministic behavior tests isolate the new transport boundary.
// The model-gate suite explicitly unmocks these and exercises the real HTTP adapter.
vi.mock("@/services/product-safety", async importOriginal => ({
  ...await importOriginal<typeof import("../src/services/product-safety")>(),
  startProductSafety: () => ({ result: Promise.resolve({ kind: "pass" as const }), cancel: () => {} }),
}));
vi.mock("@/services/inbound-translation", async importOriginal => ({
  ...await importOriginal<typeof import("../src/services/inbound-translation")>(),
  translateInbound: async (text: string) => text,
}));
