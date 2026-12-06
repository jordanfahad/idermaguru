import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveConsultationSearch } from "@/components/live-consultation-search";
import { publicSnapshotsEnabled } from "@/lib/flags";

afterEach(() => vi.unstubAllEnvs());

describe("public snapshot disclosure follows the server flag", () => {
  it.each([undefined, "false", "true"])("renders only for PUBLIC_SNAPSHOTS_ENABLED=%s", (value) => {
    vi.stubEnv("PUBLIC_SNAPSHOTS_ENABLED", value);
    const html = renderToStaticMarkup(createElement(LiveConsultationSearch, {
      curatedProducts: [], snapshotsEnabled: publicSnapshotsEnabled(),
    }));
    expect(html.includes("These pages ask search engines not to index them and block crawling in robots.txt")).toBe(value === "true");
    expect(html).not.toContain("keep a maximum of 100");
  });

  it.each(["false", "true"])("gates the Arabic disclosure when the flag is %s", (value) => {
    vi.stubEnv("PUBLIC_SNAPSHOTS_ENABLED", value);
    const html = renderToStaticMarkup(createElement(LiveConsultationSearch, {
      curatedProducts: [], initialLang: "ar", snapshotsEnabled: publicSnapshotsEnabled(),
    }));
    expect(html.includes("تطلب هذه الصفحات من محركات البحث عدم فهرستها وتمنع الزحف عبر robots.txt")).toBe(value === "true");
  });
});
