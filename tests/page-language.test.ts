import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";

const request = (path: string, host = "idermaguru.com") =>
  new NextRequest(`https://${host}${path}`, { headers: { host } });

describe("server language routing", () => {
  it("rewrites Arabic consultation HTML and preserves the app, market and question", async () => {
    const response = await proxy(request("/live-consultation-1?lang=ar&src=cicabelle-app&country=KW&q=skin"));
    const target = new URL(response.headers.get("x-middleware-rewrite")!);
    expect(target.pathname).toBe("/ar/live-consultation-1");
    expect(target.search).toBe("?lang=ar&src=cicabelle-app&country=KW&q=skin");
  });

  it.each(["en", "ar"])("selects a static %s app privacy page", async (lang) => {
    const response = await proxy(request(`/privacy-policy?src=cicabelle-app&lang=${lang}`));
    expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe(`/${lang}/privacy-policy/app-AE`);
  });

  it.each(["AE", "SA", "KW"])("preserves the selected %s market through static privacy navigation", async (country) => {
    const response = await proxy(request(`/privacy-policy?src=cicabelle-app&lang=ar&country=${country}`));
    expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe(`/ar/privacy-policy/app-${country}`);
  });

  it("selects Arabic web privacy without changing merchant-host restrictions", async () => {
    const response = await proxy(request("/privacy-policy?lang=ar", "advisor.cicabelle.com"));
    expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe("/ar/privacy-policy/web");
    const blocked = await proxy(request("/live-consultation-1?lang=ar", "advisor.cicabelle.com"));
    expect(blocked.status).toBe(307);
    expect(new URL(blocked.headers.get("location")!).pathname).toBe("/");
  });

  it.each(["/?lang=ar", "/pricing?lang=ar", "/advisor?lang=ar", "/privacy-policy", "/live-consultation-1?lang=fr"])(
    "leaves the existing English document route alone for %s", async (path) => {
      const response = await proxy(request(path));
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    },
  );
});
