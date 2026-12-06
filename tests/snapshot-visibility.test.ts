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
    expect(html.includes("published on a public page that anyone can find, including through search engines")).toBe(value === "true");
    expect(html).not.toContain("keep a maximum of 100");
  });

  it.each(["false", "true"])("gates the Arabic disclosure when the flag is %s", (value) => {
    vi.stubEnv("PUBLIC_SNAPSHOTS_ENABLED", value);
    const html = renderToStaticMarkup(createElement(LiveConsultationSearch, {
      curatedProducts: [], initialLang: "ar", snapshotsEnabled: publicSnapshotsEnabled(),
    }));
    expect(html.includes("في صفحة عامة يمكن لأي شخص العثور عليها، بما في ذلك عبر محركات البحث")).toBe(value === "true");
  });
});
