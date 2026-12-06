import { afterEach, describe, expect, it, vi } from "vitest";
import { consultationReturn, prepareConsultationReturn, readConsultationVisit, rememberConsultationReturn, saveConsultationVisit } from "../src/lib/consultation-navigation";

afterEach(() => vi.unstubAllGlobals());

function browser(url = "https://idermaguru.com/live-consultation-1?src=cicabelle-app&country=SA&lang=ar") {
  const storage = new Map<string, string>();
  const history = { state: null as unknown, replaceState(value: unknown) { this.state = value; } };
  const location = { href: url, origin: "https://idermaguru.com" };
  vi.stubGlobal("window", { history, location, sessionStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } });
  return { history, location };
}

describe("opening question across privacy navigation", () => {
  it("restores an unsent question via the privacy Back link and preserves the app context", () => {
    const { history, location } = browser();
    const first = readConsultationVisit("Is this cleanser suitable?");
    rememberConsultationReturn();
    history.state = null;
    const back = consultationReturn(location.href)!;
    expect(new URL(back.href).searchParams.get("country")).toBe("SA");
    expect(back.visit).toEqual(first);
    prepareConsultationReturn(back.href);
    expect(readConsultationVisit()).toEqual(first);
  });
  it("does not send the question again after link navigation or browser Back", () => {
    const { history, location } = browser();
    const first = readConsultationVisit("Is this cleanser suitable?");
    const oldHistory = history.state;
    rememberConsultationReturn();
    saveConsultationVisit({ ...first, sent: true });
    history.state = null;
    prepareConsultationReturn(location.href);
    expect(readConsultationVisit().sent).toBe(true);
    history.state = oldHistory;
    expect(readConsultationVisit().sent).toBe(true);
  });
  it("does not restore a different market's or unrelated visit's question", () => {
    const { history, location } = browser();
    readConsultationVisit("Is this cleanser suitable?");
    rememberConsultationReturn();
    expect(consultationReturn(location.href.replace("country=SA", "country=KW"))).toBeUndefined();
    expect(consultationReturn("/")).toBeUndefined();
    history.state = null;
    expect(readConsultationVisit().question).toBeUndefined();
  });
});


describe("real app privacy destinations", () => {
  it.each(["AE", "SA", "KW"].flatMap(market => ["en", "ar"].map(language => ({ market, language }))))("preserves q for $market $language", ({ market, language }) => {
    const url = `https://idermaguru.com/live-consultation-1?src=cicabelle-app&country=${market}${language === "ar" ? "&lang=ar" : ""}`;
    const { history } = browser(url);
    const first = readConsultationVisit("Is The Ordinary Niacinamide right for my skin?");
    rememberConsultationReturn(); history.state = null;
    prepareConsultationReturn(url);
    expect(readConsultationVisit()).toEqual(first);
    expect(consultationReturn(url)?.visit.question).toBe(first.question);
  });
});
