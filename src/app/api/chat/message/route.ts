import { startProductSafety, safetyReadLine, gateLevel } from "@/services/product-safety";
import { translateInbound, TRANSLATION_UNAVAILABLE } from "@/services/inbound-translation";
import { conversationLanguage, localise } from "@/services/language";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ESCALATION_MESSAGE } from "@/domain/skincare";
import { seedTenant } from "@/data/seed-catalog";
import { listTenantProducts } from "@/services/catalog";
import { getLLMProvider } from "@/services/llm/provider";
import { runSafetyTriage, validateAssistantTextForSafety } from "@/services/safety-triage";
import { jsonError, parseJson, RequestValidationError } from "../../_shared";

const MessageSchema = z.object({
  tenantSlug: z.string().default(seedTenant.slug),
  sessionId: z.string().optional(),
  messages: z.array(
    z.object({
      role: z.enum(["user", "assistant", "system"]),
      content: z.string().min(1),
    }),
  ),
});

export async function POST(request: Request) {
  let activeRead: ReturnType<typeof startProductSafety> | undefined;
  try {
    const input = await parseJson(request, MessageSchema);
    const own = input.messages.filter(message => message.role === "user");
    const original = own.map(message => message.content).join("\n");
    const spoken = own.reduce((lang, message) => conversationLanguage(message.content, lang), undefined as string | undefined) ?? "en";
    const translated = await translateInbound(original, spoken);
    if (translated === undefined) return NextResponse.json({ message: TRANSLATION_UNAVAILABLE, products: [], clearProducts: true,
      intake: {}, safety: { level: "CAUTION", reasons: [], recommendationAllowed: false } });
    const messages = translated === original ? input.messages : [{ role: "user" as const, content: translated }];
    activeRead = startProductSafety([{ original, ...(translated !== original ? { english: translated } : {}) }]);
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

    const mentionsProduct = products.some(product => message.toLowerCase().includes(product.name.toLowerCase()) || (product.url && message.includes(product.url)));
    if (outputSafety.recommendationAllowed && mentionsProduct) {
      const read = await activeRead.result;
      if (read.kind !== "pass") {
        message = safetyReadLine(read.kind, spoken === "ar" ? "ar" : "en");
        outputSafety.level = gateLevel(read.kind);
        outputSafety.recommendationAllowed = false;
        outputSafety.referralMessage = message;
      }
    }
    message = await localise(message, spoken, provider);
    if (!outputSafety.recommendationAllowed) outputSafety.referralMessage = message;
    return NextResponse.json({
      clearProducts: !outputSafety.recommendationAllowed,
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
