/** Exclude opening questions from stored attribution and referral URLs. */
export function withoutQuestion(value?: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (!url.searchParams.has("q")) return value;
    url.searchParams.delete("q");
    return url.href;
  } catch {
    // An unparseable URL cannot be safely filtered.
    return undefined;
  }
}

export function stripQuestionFromUrl() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("q")) return;
  url.searchParams.delete("q");
  window.history.replaceState(window.history.state, "", url);
}
