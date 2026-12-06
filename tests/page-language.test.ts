import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";

const request = (path: string, host = "idermaguru.com") =>
  new NextRequest(`https://${host}${path}`, { headers: { host } });

describe("server language routing", () => {
  it.each(["/fr/live-consultation-1", "/eng/live-consultation-1", "/not-a-locale/live-consultation-1", "/ar-SA/privacy-policy/web", "/xx/privacy-policy/web", "/ar/faq", "/en", "/ar/privacy-policy/invalid"])(
    "routes %s to the styled global 404", async path => {
      const response = await proxy(request(path));
      expect(response.status).toBe(404);
      expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname).toBe("/_not-found");
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
    },
  );
  for (const lang of ["en", "ar"]) {
    it(`redirects the internal ${lang} consultation URL permanently`, async () => {
      const response = await proxy(request(`/${lang}/live-consultation-1?src=cicabelle-app&country=SA&q=test`));
      expect(response.status).toBe(308);
      expect(response.headers.get("x-robots-tag")).toBe("noindex");
      const target = new URL(response.headers.get("location")!);
      expect(target.pathname).toBe("/live-consultation-1");
      expect(Object.fromEntries(target.searchParams)).toEqual({ src: "cicabelle-app", country: "SA", q: "test", lang });
    });
    it.each(["web", "app-AE", "app-SA", "app-KW"])(`redirects the internal ${lang} privacy %s URL`, async context => {
      const response = await proxy(request(`/${lang}/privacy-policy/${context}?q=test`));
      expect(response.status).toBe(308);
      const target = new URL(response.headers.get("location")!);
      expect(target.pathname).toBe("/privacy-policy");
      expect(target.searchParams.get("lang")).toBe(lang);
      expect(target.searchParams.get("q")).toBe("test");
      if (context !== "web") {
        expect(target.searchParams.get("src")).toBe("cicabelle-app");
        expect(target.searchParams.get("country")).toBe(context.slice(4));
      }
    });
  }
  it("preserves explicit query values on an internal redirect", async () => {
    const response = await proxy(request("/ar/privacy-policy/app-AE?lang=en&country=KW&src=cicabelle-app&extra=keep"));
    expect(new URL(response.headers.get("location")!).search).toBe("?lang=en&country=KW&src=cicabelle-app&extra=keep");
  });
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


describe("release 1 route boundaries", () => {
  it.each(["/recommendations/live-consultation-1", "/recommendations/privacy-policy"])("preserves the recommendation route for %s", async path => {
    const response = await proxy(request(path));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(response.headers.get("location")).toBeNull();
  });
  it.each(["/ar/live-consultation-1", "/en/privacy-policy/app-SA", "/fr/live-consultation-1", "/recommendations/privacy-policy"])("redirects advisor hosts once before locale routing: %s", async path => {
    const response = await proxy(request(path, "advisor.cicabelle.com"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://advisor.cicabelle.com/");
  });
});
