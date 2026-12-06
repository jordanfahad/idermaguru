import { startProductSafety, safetyReadLine, gateLevel } from "@/services/product-safety";
import { readInboundTurn, TRANSLATION_UNAVAILABLE } from "@/services/inbound-translation";
import { localise } from "@/services/language";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ESCALATION_MESSAGE } from "@/domain/skincare";
import { seedTenant } from "@/data/seed-catalog";
import { listTenantProducts } from "@/services/catalog";
import { getLLMProvider } from "@/services/llm/provider";
import { buildRecommendations } from "@/services/recommendation-engine";
import { pregnancyRoutineNote } from "@/services/routine-copy";
import { getTenantBySlug } from "@/services/catalog";
import { runSafetyTriage, validateAssistantTextForSafety } from "@/services/safety-triage";
import { jsonError, parseJson, RequestValidationError } from "../../_shared";

const MessageSchema = z.object({
  tenantSlug: z.string().default(seedTenant.slug),
  sessionId: z.string().optional(),
  language: z.string().max(12).optional(),
  gateReferral: z.enum(["refer", "urgent", "crisis", "eatingDisorder", "child", "infant"]).optional(),
  messages: z.array(
    z.object({
      role: z.enum(["user", "assistant", "system"]),
      content: z.string().min(1).max(2000),
    }),
  ),
});

export async function POST(request: Request) {
  let activeRead: ReturnType<typeof startProductSafety> | undefined;
  try {
    const input = await parseJson(request, MessageSchema);
    const messages: { role: "user" | "assistant" | "system"; content: string }[] = [];
    const shopperTurns: { original: string; english?: string }[] = [];
    let spoken = input.language ?? "en";
    for (const message of input.messages.slice(-40)) {
      if (message.role !== "user") { messages.push(message); continue; }
      const inbound = await readInboundTurn(message.content, spoken);
      if (!inbound) return NextResponse.json({ message: TRANSLATION_UNAVAILABLE, products: [],
        intake: {}, safety: { level: "CAUTION", reasons: [], recommendationAllowed: false } });
      spoken = inbound.language;
      messages.push({ ...message, content: inbound.text });
      shopperTurns.push({ original: message.content, ...(inbound.text !== message.content ? { english: inbound.text } : {}) });
    }
    if (!shopperTurns.length) return NextResponse.json({ message: spoken === "ar" ? "كيف يمكنني مساعدتك في العناية بالبشرة أو الشعر؟" : "How can I help with your skin or hair?", intake: {}, safety: { level: "LOW", reasons: [], recommendationAllowed: true } });
    activeRead = startProductSafety(shopperTurns);
    const provider = getLLMProvider();
    const products = await listTenantProducts(input.tenantSlug);
    const intake = await provider.summarizeIntake(messages);
    const safety = runSafetyTriage({
      mainConcern: intake.mainConcern ?? messages.at(-1)?.content ?? "general routine building",
      ...intake,
    });
    const draft = await provider.generateAssistantMessage({
      messages,
      approvedProducts: products,
      safety,
    });

    // Output gate (spec §3.3): scan the model's reply for diagnostic phrasing,
    // treat/cure/prevent claims, or a newly surfaced red flag. If detected, replace
    // the draft with the safe template instead of returning it to the shopper.
    const outputSafety = validateAssistantTextForSafety(draft, safety);
    let message = outputSafety.recommendationAllowed ? draft : outputSafety.referralMessage ?? ESCALATION_MESSAGE;

    // Every generated draft crosses the boundary, including paraphrased product names.
    const read = await activeRead.result;
    const failed = read.kind === "failed" || read.kind === "timeout" || read.kind === "cancelled";
    const raised = read.kind !== "pass" && read.kind !== "pregnancy" && !failed ? read.kind : undefined;
    const gateReferral = raised === "urgent" || raised === "crisis" ? raised : input.gateReferral ?? raised;
    if (gateReferral || (failed && outputSafety.recommendationAllowed)) {
      message = safetyReadLine(gateReferral ?? read.kind, spoken === "ar" ? "ar" : "en");
      outputSafety.level = gateLevel(gateReferral ?? read.kind);
      outputSafety.recommendationAllowed = false;
      outputSafety.referralMessage = message;
    } else if (read.kind === "pregnancy" && outputSafety.recommendationAllowed) {
      intake.pregnantOrBreastfeeding = true;
      const tenant = await getTenantBySlug(input.tenantSlug);
      const profile = { ...intake, mainConcern: intake.mainConcern ?? "skin care" };
      const routine = tenant ? buildRecommendations({ tenantId: tenant.id, products, profile, safety: runSafetyTriage(profile) }) : null;
      message = `${routine?.items.map(item => item.product.name).join(", ") || ""}. ${pregnancyRoutineNote[spoken === "ar" ? "ar" : "en"]}`;
    }
    message = await localise(message, spoken, provider);
    if (!outputSafety.recommendationAllowed) outputSafety.referralMessage = message;
    return NextResponse.json({
      gateReferral,
      language: spoken,
      clearProducts: Boolean(gateReferral) || (!failed && !outputSafety.recommendationAllowed),
      message,
      intake,
      safety: outputSafety,
      provider: provider.lastUsedId ?? provider.id,
    });
  } catch (error) {
    if (error instanceof RequestValidationError) return jsonError(error.message);
    throw error;
  } finally {
    activeRead?.cancel();
  }
}
