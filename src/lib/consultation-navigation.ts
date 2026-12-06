import { stripQuestionFromUrl } from "./question-url";

export type ConsultationVisit = { id: string; question?: string; sent: boolean };
type ReturnVisit = { href: string; visit: ConsultationVisit };
const PREFIX = "dg_consultation_visit_v1:";
const RETURN_KEY = "dg_consultation_return_v1";
const PENDING_KEY = "dg_consultation_pending_v1";

function read<T>(key: string): T | undefined {
  try { return JSON.parse(window.sessionStorage.getItem(key) ?? "null") ?? undefined; }
  catch { return undefined; }
}
function write(key: string, value: unknown) {
  try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* history still works */ }
}
function currentVersion(visit: ConsultationVisit): ConsultationVisit {
  return read<ConsultationVisit>(PREFIX + visit.id) ?? visit;
}
function sameDestination(left: string, right: string) {
  const a = new URL(left, window.location.origin);
  const b = new URL(right, window.location.origin);
  return a.origin === window.location.origin && b.origin === a.origin && a.pathname === b.pathname &&
    ["src", "country"].every(key => a.searchParams.get(key) === b.searchParams.get(key)) &&
    (a.searchParams.get("lang") ?? (a.pathname.startsWith("/ar/") ? "ar" : "en")) ===
    (b.searchParams.get("lang") ?? (b.pathname.startsWith("/ar/") ? "ar" : "en"));
}

export function saveConsultationVisit(visit: ConsultationVisit) {
  window.history.replaceState({ ...window.history.state, dgConsultation: visit }, "");
  write(PREFIX + visit.id, visit);
}

/** Keep an opening question in this tab across full navigations and browser Back. */
export function readConsultationVisit(question?: string): ConsultationVisit {
  let visit = window.history.state?.dgConsultation as ConsultationVisit | undefined;
  const pending = read<ReturnVisit>(PENDING_KEY);
  if (!visit && pending && sameDestination(pending.href, window.location.href)) visit = pending.visit;
  try { window.sessionStorage.removeItem(PENDING_KEY); } catch { /* optional storage */ }
  visit = visit ? currentVersion(visit) : { id: crypto.randomUUID(), question, sent: false };
  saveConsultationVisit(visit);
  stripQuestionFromUrl();
  return visit;
}

export function rememberConsultationReturn() {
  const visit = window.history.state?.dgConsultation as ConsultationVisit | undefined;
  if (visit) write(RETURN_KEY, { href: window.location.href, visit: currentVersion(visit) });
}

export function consultationReturn(fallback: string): ReturnVisit | undefined {
  const saved = read<ReturnVisit>(RETURN_KEY);
  return saved && sameDestination(saved.href, fallback)
    ? { ...saved, visit: currentVersion(saved.visit) }
    : undefined;
}

export function prepareConsultationReturn(fallback: string) {
  const saved = consultationReturn(fallback);
  if (saved) write(PENDING_KEY, saved);
}
