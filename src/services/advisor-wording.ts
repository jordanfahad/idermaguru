export const ADVISOR_WORDING_RULES =
  "Call this skin advice or a skincare routine. Never call it a consultation, diagnosis, treatment or prescription, and never describe yourself as medical.\n" +
  "Never use em-dashes, en-dashes or arrows. Use full stops between sentences, colons before explanations, or joining words. Use commas only where they read naturally.";

// URL syntax and ellipses are content, not duplicated sentence punctuation.
const protectedText = /((?:[a-z][a-z0-9+.-]*:\/\/|(?:mailto|tel|sms|data|blob):|\/\/|www\.)[^\s<>"']+|\.{3,}|…)/giu;

/** Final punctuation pass for displayed replies and both speech paths. */
export function normaliseAdvisorText(text: string): string {
  const comma = /[\u0600-\u06ff]/u.test(text) ? "، " : ", ";
  const parts = text.split(protectedText);
  return parts.map((part, index) => {
    if (index % 2) return part;
    let clean = part
      .replace(/[ \t]*[\u2013\u2014\u2190-\u21ff\u27a1\u27f0-\u27ff\u2900-\u297f\u2b00-\u2b11]+\ufe0f?[ \t]*/gu, comma)
      .replace(/([,،;؛:])[ \t]*[,،;؛:]+/gu, "$1 ")
      .replace(/([.!?؟])[ \t]*[,،;؛:]+/gu, "$1 ")
      .replace(/[,،;؛:][ \t]*([.!?؟])/gu, "$1 ")
      .replace(/([.!?؟])(?:[ \t]*\1)+/gu, "$1")
      .replace(/[ \t]+/g, " ")
      .replace(/[ \t]+([,،;؛:.!?؟])/gu, "$1");
    if (index === 0) clean = clean.trimStart().replace(/^[,،;؛:][ \t]*/gu, "");
    if (index === parts.length - 1) clean = clean.trimEnd().replace(/[ \t]*[,،;؛:]$/gu, "");
    return clean;
  }).join("").trim();
}
