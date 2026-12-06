import { pregnancyRoutineNote } from "@/services/routine-copy";
import { startProductSafety, safetyReadLine, gateLevel } from "@/services/product-safety";
import { readInboundTurn, TRANSLATION_UNAVAILABLE } from "@/services/inbound-translation";
import { localise } from "@/services/language";
import { NextResponse } from "next/server";
import { z } from "zod";
import { seedTenant } from "@/data/seed-catalog";
import { type IntakeProfileInput } from "@/domain/skincare";
import { trackEvent } from "@/services/analytics";
import { getTenantBySlug, listTenantProducts } from "@/services/catalog";
import { getSessionTenantId } from "@/services/tenant-scope";
import { withTenant } from "@/lib/tenant-context";
import { getLLMProvider } from "@/services/llm/provider";
import { buildRecommendations } from "@/services/recommendation-engine";
import { runSafetyTriage, validateAssistantTextForSafety } from "@/services/safety-triage";
import { getPrisma } from "@/server/db";
import { asPrismaJson } from "@/server/json";
import { jsonError, parseJson, RequestValidationError } from "../_shared";

const RecommendationSchema = z.object({
  language: z.string().optional(),
  gateReferral: z.enum(["refer", "urgent", "crisis", "eatingDisorder", "child", "infant"]).optional(),
  messages: z.array(z.object({ role: z.string(), content: z.string() })).optional(),
  tenantSlug: z.string().default(seedTenant.slug),
  sessionId: z.string().optional(),
  intake: z
    .object({
      ageRange: z.string().optional(),
      country: z.string().optional(),
      mainConcern: z.string().min(2),
      secondaryConcerns: z.array(z.string()).optional().default([]),
      skinType: z.string().optional(),
      sensitivity: z.string().optional(),
      pregnantOrBreastfeeding: z.boolean().optional().default(false),
      allergies: z.array(z.string()).optional().default([]),
      currentProducts: z.array(z.string()).optional().default([]),
      currentActives: z.array(z.string()).optional().default([]),
      prescriptionUse: z.boolean().optional().default(false),
      severitySelfRated: z.number().optional(),
      duration: z.string().optional(),
      symptoms: z.array(z.string()).optional().default([]),
      budgetMin: z.number().optional(),
      budgetMax: z.number().optional(),
      routinePreference: z.string().optional(),
      fragrancePreference: z.string().optional(),
      texturePreference: z.string().optional(),
      sunscreenUse: z.string().optional(),
      previousIrritationHistory: z.string().optional(),
      freeText: z.string().optional(),
    })
    .optional(),
  concern: z.string().optional(),
  skinType: z.string().optional(),
  goals: z.array(z.string()).optional().default([]),
});

export async function POST(request: Request) {
  let activeRead: ReturnType<typeof startProductSafety> | undefined;
  try {
    const input = await parseJson(request, RecommendationSchema);
    const tenant = await getTenantBySlug(input.tenantSlug);
    if (!tenant) return jsonError("Tenant not found.", 404);

    const prisma = getPrisma();
    if (prisma && input.sessionId) {
      const ownerTenantId = await getSessionTenantId(input.sessionId);
      if (!ownerTenantId) return jsonError("Unknown session.", 404);
      if (ownerTenantId !== tenant.id) return jsonError("Session does not belong to this tenant.", 403);
    }

    const profile: IntakeProfileInput = input.intake ?? {
      sessionId: input.sessionId,
      mainConcern: input.concern ?? "general routine building",
      secondaryConcerns: input.goals,
      skinType: input.skinType,
      routinePreference: "simple",
    };
    profile.sessionId = input.sessionId;
    const ownMessages = input.messages?.filter(message => message.role === "user").map(message => message.content) ?? [];
    const original = [...Object.entries(profile).filter(([key]) => key !== "sessionId").flatMap(([, value]) =>
      typeof value === "string" ? [value] : Array.isArray(value) ? value.filter(item => typeof item === "string") : []), ...ownMessages].join("\n");
    const inbound = await readInboundTurn(original, input.language);
    const spoken = inbound?.language ?? input.language ?? "en";
    const translated = inbound?.text;
    if (translated === undefined) return NextResponse.json({ products: [], items: [], explanation: TRANSLATION_UNAVAILABLE, retryable: true,
      recommendation: { summary: TRANSLATION_UNAVAILABLE, items: [], safety: { level: "CAUTION", reasons: [], recommendationAllowed: false }, disclosureText: tenant.disclosureText } });
    if (spoken !== "en" && spoken !== "ar") {
      profile.mainConcern = translated;
      profile.freeText = translated;
    }
    activeRead = startProductSafety([{ original, ...(translated !== original ? { english: translated } : {}) }], input.intake ?? profile);

    const [products, read] = await Promise.all([listTenantProducts(input.tenantSlug), activeRead.result]);
    if (read.pregnancy || read.kind === "pregnancy") profile.pregnantOrBreastfeeding = true;
    const safety = runSafetyTriage(profile);
    const recommendation = buildRecommendations({
      tenantId: tenant.id,
      profile,
      safety,
      products,
      sponsoredEnabled: true,
    });

    const provider = getLLMProvider();
    let explanation = await provider.explainRecommendations(profile, recommendation, safety);
    const postSafety = validateAssistantTextForSafety(explanation, safety);
    if (!postSafety.recommendationAllowed) {
      explanation = postSafety.referralMessage ?? recommendation.summary;
      recommendation.summary = explanation;
      recommendation.items = [];
      recommendation.safety = postSafety;
    }

    const failed = read.kind === "failed" || read.kind === "timeout" || read.kind === "cancelled";
    const raised = !failed && read.kind !== "pass" && read.kind !== "pregnancy" ? read.kind : undefined;
    const gateReferral = raised === "urgent" || raised === "crisis" ? raised : input.gateReferral ?? raised;
    if (gateReferral || (failed && recommendation.items.length)) {
      const kind = gateReferral ?? read.kind;
      // A completed read can tighten a deterministic referral, never weaken it.
      if (recommendation.safety.level !== "URGENT" || gateLevel(kind) === "URGENT") {
        explanation = safetyReadLine(kind, spoken === "ar" ? "ar" : "en");
        recommendation.safety = { ...recommendation.safety, level: gateLevel(kind), recommendationAllowed: false, referralMessage: explanation };
      }
      recommendation.items = [];
      recommendation.summary = explanation;
    }
    if (profile.pregnantOrBreastfeeding && recommendation.items.length) explanation += ` ${pregnancyRoutineNote[spoken === "ar" ? "ar" : "en"]}`;
    explanation = await localise(explanation, spoken, provider);
    if (!recommendation.safety.recommendationAllowed) {
      recommendation.summary = explanation;
      recommendation.safety.referralMessage = explanation;
    } else {
      recommendation.summary = await localise(recommendation.summary, spoken, provider);
    }
    const saved = await saveRecommendation({
      tenantId: tenant.id,
      sessionId: input.sessionId,
      recommendation,
      explanation,
    });

    await trackEvent({
      tenantId: tenant.id,
      sessionId: input.sessionId,
      type: recommendation.items.length ? "RECOMMENDATION_VIEWED" : "RED_FLAG_DETECTED",
      recommendationId: saved?.id,
      metadata: { safety: recommendation.safety.level },
    });

    return NextResponse.json({
      recommendation,
      explanation,
      gateReferral, language: spoken, retryable: failed,
      clearProducts: Boolean(gateReferral) || recommendation.safety.level === "URGENT" || recommendation.safety.level === "REFER_CLINIC",
      id: saved?.id,
      items: saved?.items ?? recommendation.items,
      products: recommendation.items.map((item) => item.product),
      pageUrl: saved?.id ? `/recommendations/${saved.id}` : undefined,
      // "ai" when OpenAI or the Claude fallback actually served; "mock" otherwise.
      source: (provider.lastUsedId ?? provider.id) === "mock" ? "mock" : "ai",
      provider: provider.lastUsedId ?? provider.id,
    });
  } catch (error) {
    if (error instanceof RequestValidationError) return jsonError(error.message);
    throw error;
  } finally {
    activeRead?.cancel();
  }
}

async function saveRecommendation(input: {
  tenantId: string;
  sessionId?: string;
  recommendation: ReturnType<typeof buildRecommendations>;
  explanation: string;
}) {
  if (!input.sessionId) return null;
  const sessionId = input.sessionId;

  return withTenant(input.tenantId, async (tx) => {
    const safety = await tx.safetyTriageResult.create({
      data: {
        sessionId,
        level: input.recommendation.safety.level,
        reasonsJson: asPrismaJson(input.recommendation.safety.reasons),
        recommendationAllowed: input.recommendation.safety.recommendationAllowed,
        referralMessage: input.recommendation.safety.referralMessage,
      },
    });

    return tx.recommendation.create({
      data: {
        tenantId: input.tenantId,
        sessionId,
        safetyTriageResultId: safety.id,
        summary: `${input.recommendation.summary}\n\n${input.explanation}`,
        routineJson: asPrismaJson({
          items: input.recommendation.items.map((item) => ({
            productId: item.product.id,
            slot: item.slot,
            usageGuidance: item.usageGuidance,
          })),
        }),
        disclosureText: input.recommendation.disclosureText,
        items: {
          create: input.recommendation.items.map((item, index) => ({
            productId: item.product.id,
            slot: item.slot,
            score: item.score.finalScore,
            reason: item.reason,
            cautionsJson: asPrismaJson(item.cautions),
            sponsored: item.sponsored,
            rank: index + 1,
          })),
        },
      },
      include: {
        items: true,
      },
    });
  });
}
