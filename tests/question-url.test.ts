import { afterEach, describe, expect, it, vi } from "vitest";
import { withoutQuestion } from "../src/lib/question-url";

const { create, event } = vi.hoisted(() => ({ create: vi.fn(async () => ({ id: "session-test" })), event: vi.fn(async () => ({ id: "event-test" })) }));
vi.mock("@/services/catalog", () => ({
  getTenantBySlug: async () => ({ id: "tenant-test", domain: "example.test" }),
  getProductByIdForTenant: async () => ({ id: "product-test", url: "https://example.test/product" }),
}));
vi.mock("@/lib/tenant-context", () => ({ withTenant: async (_id: string, fn: (tx: { userSession: { create: typeof create } }) => unknown) => fn({ userSession: { create } }) }));
vi.mock("@/services/analytics", () => ({ trackEvent: event }));
vi.mock("@/lib/session-token", () => ({ createSessionToken: async () => "test-token" }));
vi.mock("@/server/db", () => ({ getPrisma: () => null }));
import { POST } from "../src/app/api/chat/start/route";
import { GET } from "../src/app/api/r/[recommendationItemId]/route";
afterEach(() => { vi.clearAllMocks(); });

describe("opening questions never enter attribution storage", () => {
  it("filters repeated and encoded q keys while retaining market and campaign data", () => {
    expect(withoutQuestion("https://example.test/chat?q=private&country=SA&%71=also-private&utm_source=store"))
      .toBe("https://example.test/chat?country=SA&utm_source=store");
    expect(withoutQuestion("https://example.test/chat?country=KW")).toBe("https://example.test/chat?country=KW");
    expect(withoutQuestion("not a url q=private")).toBeUndefined();
  });
  it("filters both session fields at the database boundary even for an old client", async () => {
    const response = await POST(new Request("https://example.test/api/chat/start", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        sourceUrl: "https://example.test/chat?q=private-shopper-text&country=SA",
        referrer: "https://example.test/product?q=private-shopper-text&lang=ar",
      }),
    }));
    expect(response.status).toBe(200);
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      sourceUrl: "https://example.test/chat?country=SA", referrer: "https://example.test/product?lang=ar",
    }) });
    expect(JSON.stringify(create.mock.calls)).not.toContain("private-shopper-text");
  });
  it("removes questions from tracked click referrers", async () => {
    const response = await GET(new Request("https://example.test/api/r/product-test", {
      headers: { referer: "https://example.test/chat?q=private-shopper-text&country=KW" },
    }), { params: Promise.resolve({ recommendationItemId: "product-test" }) });
    expect(response.status).toBe(307);
    expect(event).toHaveBeenCalledWith(expect.objectContaining({ metadata: { referrer: "https://example.test/chat?country=KW" } }));
    expect(JSON.stringify(event.mock.calls)).not.toContain("private-shopper-text");
  });
});
