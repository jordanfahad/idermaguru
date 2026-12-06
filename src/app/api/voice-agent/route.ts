import { readsSelfCorrection } from "@/services/audience";
import { rateLimit, VOICE_CHAT } from "@/lib/rate-limit";
import { startProductSafety, safetyReadLine, gateLevel, safetyRank, strongerReferral, capShopperTurns, type ShopperTurn, type GateReferral } from "@/services/product-safety";
import { readInboundTurn, translationUnavailable } from "@/services/inbound-translation";
import { withBudget } from "@/services/llm/budget";
import { pregnancyRoutineNote, routineCardCopy, routineUsage } from "@/services/routine-copy";
import { NextResponse } from "next/server";
import { ADVISOR_WORDING_RULES, normaliseAdvisorText } from "@/services/advisor-wording";
import { z } from "zod";
import { seedTenant } from "@/data/seed-catalog";
import { tenantSlugForRequestHost } from "@/services/merchant-domains";
import { ESCALATION_MESSAGE, escalationMessage, type IntakeProfileInput, type ProductCatalogItem, type SafetyTriage } from "@/domain/skincare";
import { getTenantBySlug, listTenantProducts, productForReference } from "@/services/catalog";
import { blockedInMarket, type CicabelleMarket } from "@/lib/cicabelle-market";
import { getLLMProvider, UNREADABLE_ANSWER } from "@/services/llm/provider";
import { buildRecommendations, passesHardFilters } from "@/services/recommendation-engine";
import { runSafetyTriage, validateAssistantTextForSafety } from "@/services/safety-triage";
import { areaLabel, areaRoute, type BodyArea } from "@/services/body-area";
import {
  classifyDistress,
  distressCopy,
  reactionTo,
  readsSorrow,
  REACTION_PROMPT,
  sorrowCopy,
  sorrowLead,
  usableReaction,
} from "@/services/empathy";
import { soldOutProductIds } from "@/services/stock";
import { childCopy, isChild, readsAge, readsThirdParty } from "@/services/audience";
import {
  agentCopy,
  beginConcern,
  classifyAside,
  classifyOpening,
  detectLang,
  extractSkinType,
  findProductByQuery,
  isHairConcern,
  mentionsSkinOrHair,
  nextQuestion,
  readProductQuery,
  readAdjustment,
  readFollowup,
  nameMatchesBrandToken,
  readNewConcern,
  readOriginPreference,
  readsDone,
  readsFarewell,
  readsMicCheck,
  readsProductQuestion,
  readsMore,
  readsStillThere,
  slotsToProfile,
  summariseSlots,
  updateSlots,
  type AgentLang,
  type AgentSlots,
} from "@/services/voice-agent";
import { derivedConcerns, productFamily, productKind, routineStep, type RoutineStep } from "@/services/product-taxonomy";
import { isRtl, localise, type LanguageCode } from "@/services/language";
import { jsonError, parseJson, RequestValidationError } from "../_shared";

export const runtime = "nodejs";

const SlotsSchema = z.object({
  retryProductTurn: z.object({ utterance: z.string().max(2000), ask: z.enum(["about", "actives", "suits"]).optional(), product: z.string().max(200).optional() }).optional(),
  awaitingPhotoContext: z.boolean().optional(),
  photoDescription: z.string().max(2000).optional(),
  shownFocusId: z.string().max(200).optional(),
  shownProductIds: z.array(z.string().max(200)).max(50).optional(),
  pendingUsage: z.boolean().optional(),
  gateReferral: z.enum(["refer", "urgent", "crisis", "eatingDisorder", "child", "infant", "pregnancy"]).optional(),
  shopperTurns: z.array(z.object({ original: z.string(), english: z.string().optional() })).transform(capShopperTurns).optional(),
  referralLevel: z.enum(["REFER_CLINIC", "URGENT"]).optional(),
  mainConcern: z.string().optional(),
  skinType: z.string().optional(),
  pregnantOrBreastfeeding: z.boolean().optional(),
  allergies: z.array(z.string()).optional(),
  bodyArea: z
    .enum(["face", "neck", "scalp", "hands", "underarms", "elbows-knees", "feet", "intimate", "body"])
    .optional(),
  askedPregnancy: z.boolean().optional(),
  askedAllergies: z.boolean().optional(),
  askedSkinType: z.boolean().optional(),
  askedBodyArea: z.boolean().optional(),
  askedAllergyNames: z.boolean().optional(),
  // Must be listed, or zod strips it from the round trip and the agent forgets
  // it gave up on the skin type — then asks for it again after the next answer.
  skinTypeUnknown: z.boolean().optional(),
  bodyAreaUnknown: z.boolean().optional(),
  misses: z.number().optional(),
  offTopic: z.number().optional(),
  // Without these the conversation resets at the routine: the shopper asks for
  // something stronger, the slots come back without the request, and the same
  // routine is read out again.
  gaveRoutine: z.boolean().optional(),
  lastRoutine: z.array(z.string()).optional(),
  routineShape: z.enum(["simple", "full"]).optional(),
  gentle: z.boolean().optional(),
  dislikedIds: z.array(z.string()).optional(),
  ageYears: z.number().optional(),
  forSomeoneElse: z.boolean().optional(),
  sawPhoto: z.boolean().optional(),
  awaitingConcern: z.boolean().optional(),
  pinnedIds: z.array(z.string()).optional(),
  dislikedBrands: z.array(z.string()).optional(),
  preferredOrigin: z.enum(["korean", "french"]).optional(),
  keptConcerns: z.array(z.string()).optional(),
});

const AgentSchema = z.object({
  tenantSlug: z.string().default(seedTenant.slug),
  sessionId: z.string().optional(),
  utterance: z.string().max(2000).default(""),
  // Any BCP-47-ish code; the client echoes back whatever we last detected.
  language: z.string().max(12).optional(),
  seeded: z.boolean().optional(),
  source: z.enum(["typed", "chip"]).optional(),
  slots: SlotsSchema.optional(),
  // What the shopper is looking at, when the advisor was opened from a product
  // page. A handle, a URL, an id or an SKU — resolved against this tenant's
  // catalogue, so a value that matches nothing simply means no product rather
  // than an error. Capped because it arrives from a storefront's HTML.
  product: z.string().max(200).optional(),
  // Which of the offered follow-ups was tapped.
  //
  // An explicit intent rather than the chip's own words as free text: "What's
  // it good for?" run through the opening classifier reads as a tangent, and
  // the shopper would be told skin and hair are all we cover. A button we drew
  // ourselves should not have to be understood.
  ask: z.enum(["about", "actives", "suits"]).optional(),
  // Cicabelle's Saudi and Kuwait stores: products that cannot be sold or shipped
  // there are never picked, named or shown. Absent means the UAE, as before.
  market: z.enum(["AE", "SA", "KW"]).optional(),
});

/** The same product lookup, minus anything this market cannot be sold. */
async function focusInMarket(market: CicabelleMarket | undefined, reference: string, tenantSlug: string) {
  const product = await productForReference(reference, tenantSlug);
  return product && !blockedInMarket(market ?? "AE", product.url) ? product : null;
}

async function catalogueForMarket(tenantSlug: string, market: CicabelleMarket | undefined) {
  const products = await listTenantProducts(tenantSlug);
  return market && market !== "AE" ? products.filter((product) => !blockedInMarket(market, product.url)) : products;
}

/**
 * One turn of the voice concierge.
 *
 * The dialogue backbone is deterministic (see services/voice-agent.ts) so the
 * safety questions are always asked and answered before any product is spoken.
 * The LLM only enriches understanding and phrasing; product selection always
 * goes through runSafetyTriage + buildRecommendations, so the agent can never
 * name a product the engine filtered out.
 */
function referredSlots(slots: AgentSlots, level: SafetyTriage["level"]): AgentSlots {
  return { ...slots, referralLevel: level === "URGENT" ? "URGENT" : "REFER_CLINIC" };
}

export async function POST(request: Request) {
  const limited = rateLimit(request, VOICE_CHAT);
  if (limited) return limited;
  let activeRead: ReturnType<typeof startProductSafety> | undefined;
  try {
    const parsed = await parseJson(request, AgentSchema);
    // Whose catalogue this turn recommends from.
    //
    // On a host that serves exactly one merchant, that host decides and the
    // body is ignored: the request came from a page whose HTML the shopper can
    // edit, and a merchant who has pointed DNS at us should not be one devtools
    // change away from having their advisor recommend somebody else's shelf.
    // Everywhere else — the shared bubble on our own origin — there is no
    // hostname to ask, so the embed's slug stands, as it always has for chat.
    const pinned = await tenantSlugForRequestHost(request.headers.get("host"));
    const input = pinned ? { ...parsed, tenantSlug: pinned } : parsed;
    const before = { ...(input.slots ?? {}) } as AgentSlots;
    if (readsSelfCorrection(input.utterance) && (before.gateReferral === "child" || before.gateReferral === "infant" || (!before.gateReferral && before.referralLevel !== "URGENT" && typeof before.ageYears === "number" && before.ageYears < 10))) {
      delete before.gateReferral; delete before.referralLevel; delete before.ageYears;
      before.forSomeoneElse = false;
    }
    const original = input.utterance;
    const inbound = await readInboundTurn(original, input.language, input.seeded);
    const spoken = inbound?.language ?? input.language ?? "en";
    const lang: AgentLang = spoken === "ar" ? "ar" : "en";
    const copy = agentCopy(lang);
    const referralLine = (message?: string) => (message === ESCALATION_MESSAGE ? escalationMessage(lang) : message);
    const say = async (text: string) => normaliseAdvisorText(await localise(text, spoken, getLLMProvider()));
    const shopperTurns: ShopperTurn[] = capShopperTurns([...(before.shopperTurns ?? []), ...(original.trim() ? [{ original, ...(inbound && inbound.text !== original ? { english: inbound.text } : {}) }] : [])]);
    input.utterance = inbound?.text ?? original;
    const correctedAge = readsAge(input.utterance);
    if (correctedAge !== undefined && !isChild(correctedAge) && (before.gateReferral === "child" || before.gateReferral === "infant" ||
      (!before.gateReferral && before.referralLevel !== "URGENT" && isChild(before.ageYears)))) {
      delete before.gateReferral;
      delete before.referralLevel;
      before.ageYears = correctedAge;
    }
    const retry = before.retryProductTurn;
    if (retry && (original === retry.utterance || /^(?:try again|retry|حاول مرة أخرى|حاول مره اخرى|أعد المحاولة|اعد المحاولة)[.!?؟]*$/i.test(original.trim()))) {
      input.utterance = retry.utterance;
      input.ask = retry.ask;
      input.product = retry.product ?? input.product;
    }
    // Old pregnancy-only flags are profile constraints, never a permanent refusal.
    if (before.gateReferral === "pregnancy") {
      before.pregnantOrBreastfeeding = true;
      delete before.gateReferral;
      delete before.referralLevel;
    }
    let unplaced = false;
    const typedRead = !input.ask && input.source !== "chip" && (original.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0) >= 4;
    if (typedRead) activeRead = startProductSafety(shopperTurns, slotsToProfile(before));
    const respond = async (payload: { slots?: AgentSlots; products?: unknown[]; focus?: unknown; [key: string]: unknown }) => {
      const next: typeof payload & { slots: AgentSlots } = { ...payload, slots: { ...(payload.slots ?? before), ...(shopperTurns.length ? { shopperTurns } : {}) } };
      const candidate = Boolean(payload.products?.length || payload.focus);
      const needsReview = typedRead || (unplaced && !input.ask && input.source !== "chip");
      const deterministicKind: GateReferral | undefined = payload.safetyLevel === "URGENT" ? "urgent"
        : payload.safetyLevel === "REFER_CLINIC" ? isChild(next.slots.ageYears) ? "child" : "refer" : undefined;
      const retained = strongerReferral(strongerReferral(before.gateReferral, next.slots.gateReferral), deterministicKind);
      if (payload.phase === "referral" && (payload.safetyLevel === "URGENT" || payload.safetyLevel === "REFER_CLINIC")) {
        next.clearProducts = true;
        next.focus = null;
        next.products = [];
      }
      const finish = () => {
        if (next.clearProducts) {
          next.slots.shownProductIds = [];
          delete next.slots.shownFocusId;
        }
        if (next.products?.length) next.slots.shownProductIds = next.products.map(product => (product as { id: string }).id);
        if (next.focus) next.slots.shownFocusId = (next.focus as { id: string }).id;
        return NextResponse.json(next);
      };
      const pregnancyAdded = next.slots.pregnantOrBreastfeeding && !before.pregnantOrBreastfeeding;
      if (!candidate && !needsReview && !activeRead && !pregnancyAdded) return finish();
      if (candidate || needsReview) activeRead ??= startProductSafety(shopperTurns, slotsToProfile(next.slots));
      const result = activeRead ? await activeRead.result : { kind: "pass" as const, pregnancy: false };
      const failed = result.kind === "failed" || result.kind === "timeout" || result.kind === "cancelled";
      if (result.pregnancy || result.kind === "pregnancy") next.slots.pregnantOrBreastfeeding = true;
      // Completed flags can only strengthen the response already selected.
      if (retained && safetyRank(result.kind) <= safetyRank(retained)) return finish();
      if (result.kind === "pass" || result.kind === "pregnancy" || (failed && !candidate)) {
        if (candidate && !failed) delete next.slots.retryProductTurn;
        if (next.slots.pregnantOrBreastfeeding && (result.kind === "pregnancy" || !before.pregnantOrBreastfeeding)) {
          const catalogue = await catalogueForMarket(input.tenantSlug, input.market);
          const tenant = await getTenantBySlug(input.tenantSlug);
          const profile = slotsToProfile(next.slots, input.sessionId);
          const triage = runSafetyTriage(profile);
          const allowed = new Set(catalogue.filter(product => tenant && passesHardFilters(product, profile, tenant.id, triage)).map(product => product.id));
          if (payload.products?.length) {
            next.products = payload.products.filter(product => allowed.has((product as { id: string }).id));
            next.slots.lastRoutine = next.products.map(product => (product as { id: string }).id);
            next.reply = await say(`${next.products.length ? copy.result(next.products.length) : copy.noProducts} ${pregnancyRoutineNote[lang]}`);
            next.speech = undefined;
          } else {
            next.reply = await say(`${String(payload.reply ?? "")} ${pregnancyRoutineNote[lang]}`);
            next.speech = undefined;
          }
          if (payload.focus && !allowed.has((payload.focus as { id: string }).id)) {
            next.focus = null;
            next.suggestions = [];
            next.reply = await say(pregnancyRoutineNote[lang]);
          }
          if ([...(before.shownProductIds ?? []), ...(before.lastRoutine ?? []), ...(before.pinnedIds ?? [])].some(id => !allowed.has(id)) ||
            (before.shownFocusId && !allowed.has(before.shownFocusId))) next.clearProducts = true;
        }
        return finish();
      }
      const slots: AgentSlots = { ...next.slots, gaveRoutine: before.gaveRoutine, lastRoutine: before.lastRoutine };
      if (failed) slots.retryProductTurn = { utterance: input.utterance, ask: input.ask, product: input.product };
      else {
        slots.gateReferral = result.kind as GateReferral;
        slots.referralLevel = gateLevel(result.kind) === "URGENT" ? "URGENT" : "REFER_CLINIC";
        delete slots.retryProductTurn;
        slots.shownProductIds = [];
        delete slots.shownFocusId;
      }
      return NextResponse.json({ reply: await say(safetyReadLine(result.kind, lang)), phase: failed ? "asking" : "referral", slots,
        products: [], focus: null, ...(failed ? {} : { suggestions: [], clearProducts: true }), safetyLevel: gateLevel(result.kind), language: spoken, rtl: isRtl(spoken), retryable: failed });
    };

    if (!inbound) return await respond({
      reply: translationUnavailable(input.language ?? "en"), phase: "asking", slots: { ...before, shopperTurns },
      products: [], language: spoken, rtl: isRtl(spoken), retryable: true,
    });

    // Inspect the raw utterance before product buttons or any conversation
    // classifier can return. Stored slots cannot hide a new medical concern.
    const rawSafety = runSafetyTriage({ mainConcern: input.utterance });

    // Preserve the specific distress copy unless it would downgrade urgency.
    //
    // "I have a bullet wound" was answered with "Just to be clear, I only cover
    // skin and hair here" — true, and a horrible thing to say to someone. The
    // clinical triage below never saw it (no pattern in it mentions being shot)
    // and the tangent classifier did exactly what it was built to do. This runs
    // ahead of both: the reply is the same referral either way, but it opens by
    // acknowledging what was actually said.
    const distress = classifyDistress(input.utterance);
    if (before.gateReferral && (safetyRank(before.gateReferral) >= 4 || (rawSafety.level !== "URGENT" && distress !== "emergency" && distress !== "crisis"))) {
      return await respond({ reply: await say(safetyReadLine(before.gateReferral, lang)), phase: "referral", slots: before,
        products: [], focus: null, clearProducts: true, safetyLevel: gateLevel(before.gateReferral), language: spoken, rtl: isRtl(spoken) });
    }
    // A new emergency can raise a retained referral, but no later shopping
    // request or product chip can clear it. A fresh routine sends empty slots.
    if (before.referralLevel && distress !== "crisis" && (before.referralLevel === "URGENT" ||
      (rawSafety.level !== "URGENT" && (!distress || distress === "urgent-care")))) {
      return await respond({
        reply: await say(before.referralLevel === "URGENT" ? distressCopy("emergency", lang) : escalationMessage(lang)),
        phase: "referral",
        slots: before,
        products: [],
        safetyLevel: before.referralLevel,
        language: spoken,
        rtl: isRtl(spoken),
      });
    }
    if (distress && (rawSafety.level !== "URGENT" || distress !== "urgent-care")) {
      return await respond({
        reply: await say(distressCopy(distress, lang)),
        phase: "referral",
        slots: { ...referredSlots(before, distress === "urgent-care" ? "REFER_CLINIC" : "URGENT"), ...(distress === "crisis" ? { gateReferral: "crisis" as const } : {}) },
        products: [],
        safetyLevel: distress === "urgent-care" ? "REFER_CLINIC" : "URGENT",
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    if (!rawSafety.recommendationAllowed) {
      const line = rawSafety.level === "URGENT"
        ? distressCopy("emergency", lang)
        : referralLine(rawSafety.referralMessage) ?? copy.noProducts;
      return await respond({
        reply: await say(line),
        phase: "referral",
        slots: referredSlots(before, rawSafety.level),
        products: [],
        safetyLevel: rawSafety.level,
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    // Once a child's age is known it holds for the rest of the session. Without
    // this, every later turn fell through to the generic clinical referral —
    // a shopper who answered "no" twice got a wall of text about breathing
    // difficulties instead of the answer they had already been given.
    const observedAge = readsAge(input.utterance);
    const childSlots = observedAge === undefined ? before : {
      ...before, ageYears: observedAge,
      forSomeoneElse: before.forSomeoneElse || readsThirdParty(input.utterance),
    };
    if (isChild(childSlots.ageYears)) {
      const retainedChild = childSlots;
      return await respond({
        reply: await say(childCopy(retainedChild.ageYears!, lang, Boolean(retainedChild.forSomeoneElse))),
        phase: "referral",
        slots: retainedChild,
        products: [],
        safetyLevel: "REFER_CLINIC",
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    // SAFETY RUNS FIRST, ON EVERY TURN, BEFORE ANYTHING CAN SHORT-CIRCUIT IT.
    //
    // It used to run last, on the assembled profile. Two ways that failed: an
    // answer fitting no slot was discarded before triage saw it ("I have blue
    // patches"), and the tangent classifier below returned first, so "I feel
    // nauseous" was answered with "I only cover skin and hair here" instead of
    // being escalated. A shopper who says something alarming gets the referral
    // no matter which question happens to be open.
    const turnSafety = runSafetyTriage({
      ...slotsToProfile(before, input.sessionId),
      mainConcern: [before.mainConcern, input.utterance].filter(Boolean).join(". "),
    });
    if (!turnSafety.recommendationAllowed) {
      return await respond({
        reply: await say(turnSafety.level === "URGENT" ? distressCopy("emergency", lang) : referralLine(turnSafety.referralMessage) ?? copy.noProducts),
        phase: "referral",
        slots: referredSlots(before, turnSafety.level),
        products: [],
        safetyLevel: turnSafety.level,
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    /*
     * A tapped follow-up.
     *
     * Answered here, above every classifier, because these are buttons this
     * service drew: running "What's it good for?" through the tangent
     * classifier gets the shopper told that skin and hair are all we cover.
     *
     * "about" and "actives" are answered from our own structured fields and
     * need to know nothing about the shopper. "suits" is the one that does, so
     * it falls through to the ordinary concern question and the whole safety
     * dialogue follows from there exactly as it always has.
     */
    if (input.ask && input.ask !== "suits") {
      activeRead ??= startProductSafety(shopperTurns, slotsToProfile(before));
      const focus = input.product ? await focusInMarket(input.market, input.product, input.tenantSlug) : null;
      if (focus) {
        const line =
          input.ask === "about"
            ? aboutLine(focus, copy, lang)
            : copy.productActives(focus.name, readableList(focus.activeIngredientsJson, lang));
        return await respond({
          reply: await say(line),
          speech: speakable(spoken, "", line),
          phase: "asking",
          slots: input.slots ?? {},
          products: [],
          // Not `products`. The card for the thing the shopper is already
          // looking at is not a routine, and the panel that renders `products`
          // is headed "Your routine — 1 step" — which both mislabels it and
          // takes the place of the chips, so the offer arrived with nowhere to
          // put its own follow-ups.
          focus: focusCard(focus),
          // The tapped chip is gone; what is left is what is still worth
          // offering, so the panel does not invite the same tap twice.
          suggestions: suggestionsFor(focus, copy).filter((chip) => chip.ask !== input.ask),
          language: spoken,
          rtl: isRtl(spoken),
        });
      }
    }

    // Tapped "Is it right for my skin?" — start the questions that answer it.
    //
    // Not conditional on the utterance being empty. The panel sends the chip's
    // own words along as what the shopper "said", so they appear in the
    // transcript — which means the utterance is NEVER empty here, and gating on
    // that sent every tap of this chip into the tangent classifier to be told
    // that skin and hair are all we cover. The intent is what decides.
    if (input.ask === "suits") {
      return await respond({
        reply: await say(copy.askConcern),
        speech: speakable(spoken, "", copy.askConcern),
        phase: "asking",
        slots: input.slots ?? {},
        products: [],
        suggestions: [],
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    // Opening turn: greet and ask for the concern.
    if (!input.utterance.trim() && !input.slots?.mainConcern) {
      // Opened from a product page, the advisor names what the shopper is
      // looking at. Resolved against the tenant's own catalogue rather than
      // trusted: the reference comes from a storefront's HTML, and repeating
      // an unverified string back as though we knew the product would let any
      // page put words in the advisor's mouth. Unresolved means the ordinary
      // greeting — being told nothing and being told something we cannot find
      // are the same thing to the shopper, and both are better than a wrong
      // product name.
      const focus = input.product ? await focusInMarket(input.market, input.product, input.tenantSlug) : null;
      const opening = focus ? copy.greetingAboutProduct(focus.name) : copy.greeting;
      return await respond({
        reply: await say(opening),
        speech: speakable(spoken, "", opening),
        phase: "asking",
        slots: {},
        products: [],
        // The card is the product the shopper is standing in front of, not a
        // recommendation — see focusCard — so it travels in its own field and
        // the routine column stays empty until there is a routine.
        focus: null,
        suggestions: focus ? suggestionsFor(focus, copy) : [],
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    // BAD NEWS THAT IS NOT AN EMERGENCY.
    //
    // "My dog died" was answered "That one's outside my world, I'm afraid —
    // skin and hair are what I know." Every word of that is true and all of it
    // is horrible. Grief is not a tangent to be redirected; it is a sentence to
    // be answered. Unlike distress this does not end the session — the open
    // question still follows, so a shopper who wants to carry on can.
    // Only when the bad news is ALL they said. "I have scars after the accident"
    // is bad news and a question we can answer, and diverting it would be its
    // own kind of not listening — that one gets a short condolence in front of
    // the ordinary flow instead, further down.
    const sorrow = readsSorrow(input.utterance);
    if (sorrow && !mentionsSkinOrHair(input.utterance)) {
      const pendingSorrow = nextQuestion(before, lang);
      const leadIn = sorrowCopy(sorrow, lang);
      const question = pendingSorrow?.question;
      return await respond({
        reply: await say(question ? `${leadIn} ${question}` : leadIn),
        speech: speakable(spoken, leadIn, question),
        phase: "asking",
        slots: pendingSorrow?.slots ?? before,
        products: [],
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    /*
     * "So what's this Huda Beauty product about? Can you tell me?"
     *
     * Asked three times, on the product page, and answered three times with
     * "how would you describe your skin — oily, dry, combination, or
     * sensitive?". The shopper's third try was "I'm asking you about this
     * product because I am on the product page", which is a person telling us
     * plainly that we are not listening.
     *
     * The route knew the product all along. It just had exactly one way in:
     * tapping the chip. A shopper who says the same thing out loud instead of
     * tapping it went into the ordinary dialogue, where "what's this product
     * about" is not a skin concern and not a tangent, so it became the main
     * concern and the interview started.
     *
     * Below the safety triage on purpose, and not negotiable: "what is this,
     * my face is burning" is a question about a product and an emergency, and
     * the emergency is answered first.
     */
    /*
     * Only when the product is the WHOLE of what they said.
     *
     * "What is this? My face is burning and blistering after using it" is a
     * question about a product and a person in discomfort, and answering it
     * with a product blurb — which is what this branch did before the gate —
     * walks straight past the second half. Left to the ordinary dialogue it
     * gets "that sounds really uncomfortable, sorry you're dealing with it"
     * and the interview that follows from it.
     *
     * The same gate is why "is this right for my skin?" is not answered here
     * either: that one needs the safety questions, and asking them is what the
     * ordinary dialogue is for.
     */
    const askedAboutProduct = input.product && readsProductQuestion(input.utterance);
    if (askedAboutProduct) {
      const focus = await focusInMarket(input.market, input.product!, input.tenantSlug);
      if (focus) {
        const line = aboutLine(focus, copy, lang);
        return await respond({
          reply: await say(line),
          speech: speakable(spoken, "", line),
          phase: "asking",
          slots: before,
          products: [],
          focus: focusCard(focus),
          // "about" is what was just answered; what is left is what is still
          // worth offering.
          suggestions: suggestionsFor(focus, copy).filter((chip) => chip.ask !== "about"),
          language: spoken,
          rtl: isRtl(spoken),
        });
      }
    }

    // The opening line was never checked against anything: whatever the shopper
    // said first became the main concern, so "I have a leg pain" was answered
    // with "understood — how would you describe your skin?" and "do you sell
    // iphones" became a skin concern. Nothing off-topic is stored.
    if (!before.mainConcern && !before.awaitingPhotoContext && !retry) {
      // "Hello can you hear me" is a person checking the microphone works —
      // it got the off-topic brush-off, which reads as a machine failing a
      // human test. Confirm warmly, then ask.
      if (readsMicCheck(input.utterance)) {
        return await respond({
          reply: await say(`${copy.aside.hearing} ${copy.askConcern}`),
          speech: speakable(spoken, copy.aside.hearing, copy.askConcern),
          phase: "asking",
          slots: before,
          products: [],
          language: spoken,
          rtl: isRtl(spoken),
        });
      }
      const opening = readProductQuery(input.utterance) ? null : classifyOpening(input.utterance);
      if (opening) {
        unplaced = opening === "offtopic";
        const leadIn = opening === "elsewhere" ? copy.aside.elsewhere : copy.aside.offtopic;
        return await respond({
          reply: await say(`${leadIn} ${copy.askConcern}`),
          speech: speakable(spoken, leadIn, copy.askConcern),
          phase: "asking",
          slots: before,
          products: [],
          language: spoken,
          rtl: isRtl(spoken),
        });
      }
    }

    // Greetings, "what are you?", thanks, or a genuine tangent: answer it, then
    // steer back to the question that's still open instead of parsing it as a
    // skin concern or failing to understand.
    // While waiting for the allergen list, whatever they say IS the answer -
    // an ingredient name must never be mistaken for a tangent.
    const awaitingSafetyAnswer = (Boolean(before.askedPregnancy) && before.pregnantOrBreastfeeding === undefined) ||
      (Boolean(before.askedAllergies) && before.allergies === undefined);
    const awaitingSkinType = Boolean(before.askedSkinType) && !before.skinType && !before.skinTypeUnknown;
    const awaitingAllergens = Boolean(before.askedAllergyNames) && before.allergies === undefined;
    // Same trap as the allergen list, and it swallowed the answer to the
    // question this release added: "on my hands" contains no word the skin
    // vocabulary knows, so asking "whereabouts is it?" and being told "on my
    // hands" produced "That one's outside my world, I'm afraid." Whatever is
    // said while a question is open is an answer to that question.
    const awaitingArea = Boolean(before.askedBodyArea) && !before.bodyArea && !before.bodyAreaUnknown;
    // "make it stronger" mentions nothing this advisor's vocabulary knows, so
    // once a routine is on screen it read as a tangent and got the off-topic
    // bridge. It is an instruction about the routine, and it is handled below.
    const adjusting = Boolean(before.gaveRoutine) && readAdjustment(input.utterance) !== null;
    // "She's four years old" mentions nothing in the skin vocabulary, so the
    // tangent classifier took it — the single most important fact in that
    // conversation, discarded as small talk.
    const statesAge = readsAge(input.utterance) !== undefined;
    // "swap something" and "why?" name nothing in the skin vocabulary, so the
    // tangent classifier claimed them — the same trap as the allergen list and
    // the body-area answer before them.
    const followup = before.gaveRoutine ? readFollowup(input.utterance) : null;
    // A NEW concern outranks every routine follow-up. "I want to add more for
    // my acne", said over a dandruff routine, contains "add more" — the
    // adjustment reader claimed it and rebuilt the same three hair products
    // while the acne went unheard. A concern that is not part of the current
    // one starts a fresh interview (keeping everything known about the person);
    // after "anything else?" was answered yes, the next utterance IS the new
    // concern whatever words it uses.
    const routineSettled = Boolean(before.gaveRoutine) && !nextQuestion(before, lang);
    // A goodbye ends the visit from ANYWHERE — mid-interview, over a routine,
    // while the closer waits. It outranks every conversational reader below:
    // left to them, "Goodbye." rebuilt the routine, "Goodbye, thank you so
    // much." was answered "Any time.", and "Bye-bye." got the off-topic
    // brush-off — a shopper trying to leave three times, never heard.
    const done =
      readsFarewell(input.utterance) ||
      ((routineSettled || Boolean(before.awaitingConcern)) && readsDone(input.utterance));
    const wantsMore = routineSettled && !before.awaitingConcern && readsMore(input.utterance);
    const newConcern = done
      ? null
      : (routineSettled ? readNewConcern(input.utterance, before.mainConcern) : null) ??
        (before.awaitingConcern && !classifyOpening(input.utterance) ? input.utterance.trim() || null : null);
    // "Do you have any hair serum?" — asked three ways in one live session and
    // answered, all three times, by re-reading the same routine. And "Do you
    // have a Miley hair oil" as the very FIRST words was swallowed into the
    // interview as if it were a concern. A question about a product gets an
    // answer about that product, at any point in the conversation. Shape only
    // here; the handler below acts only when the catalogue actually matches.
    // Never while the allergen list or the body-area answer is open: "what
    // about my hands" is an answer to the question, not a shopping query.
    // A usage question refers to the displayed IDs and must not rebuild the routine.
    const usageQuestion = routineSettled && !adjusting && !newConcern && /\b(?:how (?:do|should|can) I (?:use|apply)|how to (?:use|apply)|how (?:often|many times)|when (?:do|should|can) I (?:use|apply)|(?:can|may) I use|use (?:these|them) together|(?:should|does|can) (?:the )?(?:serum|cleanser|moisturi[sz]er|sunscreen) go (?:on )?(?:before|after)|kif asta[5k]dem|how do I use them)\b|(?:كيف|كم مرة|متى|هل أقدر|هل اقدر).*?(?:أستخدم|استخدم|أستعمل|استعمل)|(?:أستخدم|استخدم).*?(?:مرتين|باليوم|ليلة|ليله|عادي)/i.test(input.utterance);
    if (usageQuestion || (routineSettled && before.pendingUsage && !done)) {
      const catalogue = await catalogueForMarket(input.tenantSlug, input.market);
      const current = catalogue.filter(product => (before.shownProductIds ?? before.lastRoutine)?.includes(product.id)).map(product => {
        const step = routineStep(product);
        return { ...product, step, slot: routineCardCopy({ step, slot: slotLabelFor(step), reason: "" }, lang).slot };
      });
      const item = matchRoutineItem(input.utterance, current) ?? (current.length === 1 ? current[0] : null);
      const together = /these|them|together|مع بعض|معاً|معا|الترتيب/i.test(input.utterance);
      const line = !item && together && current.length > 1 ? (lang === "ar" ? "يُرجى اتباع ترتيب الروتين وتعليمات كل عبوة، وإضافة منتج جديد واحد في كل مرة. تُتّبع أي ملاحظات على البطاقات عن فصل المنتجات أو استخدامها في ليالٍ مختلفة." : "Follow the routine order and each product label, adding one new product at a time. Follow any card notes about separating products or using them on different nights.") : item ? `${item.name}: ${routineUsage(item.step, lang)}${before.pregnantOrBreastfeeding ? ` ${pregnancyRoutineNote[lang]}` : ""}`
        : lang === "ar" ? "أي منتج تقصد؟ يُرجى ذكر اسمه أو خطوته في الروتين." : "Which product do you mean? Please name it or its step in the routine.";
      return await respond({ reply: await say(line), phase: "asking", slots: { ...before, pendingUsage: !item && !together }, products: [], language: spoken, rtl: isRtl(spoken) });
    }
    const productQuery =
      !done && !wantsMore && !newConcern && !adjusting && !awaitingAllergens && !awaitingArea
        ? readProductQuery(input.utterance)
        : null;
    // "It's still there" is a complaint about the routine, not a tangent —
    // it got "outside my world" at the exact moment trust needed repairing.
    const grievance = routineSettled && !newConcern && readsStillThere(input.utterance);
    const originPref = !newConcern ? readOriginPreference(input.utterance) : undefined;
    const aside = before.mainConcern && readsMicCheck(input.utterance) ? "hearing" :
      before.mainConcern &&
      !awaitingAllergens &&
      !awaitingSafetyAnswer &&
      !awaitingSkinType &&
      !awaitingArea &&
      !adjusting &&
      !statesAge &&
      !followup &&
      !done &&
      !wantsMore &&
      !newConcern &&
      !productQuery &&
      !grievance &&
      !originPref && !retry
        ? classifyAside(input.utterance)
        : null;

    // "No, that's everything" closes the visit warmly instead of bouncing off
    // the tangent classifier; a bare "yes" opens the floor for the next thing.
    if (done) {
      return await respond({
        reply: await say(copy.wrapUp),
        speech: speakable(spoken, "", copy.wrapUp),
        phase: "farewell",
        slots: { ...before, awaitingConcern: undefined },
        products: [],
        language: spoken,
        rtl: isRtl(spoken),
      });
    }
    if (wantsMore) {
      return await respond({
        reply: await say(copy.whatElse),
        speech: speakable(spoken, "", copy.whatElse),
        phase: "asking",
        slots: { ...before, awaitingConcern: true },
        products: [],
        language: spoken,
        rtl: isRtl(spoken),
      });
    }
    if (aside && !retry) {
      unplaced = aside === "offtopic";
      const pendingAside = nextQuestion(before, lang);
      const offTopicRun = aside === "offtopic" ? (before.offTopic ?? 0) + 1 : 0;

      let leadIn: string;
      let question = pendingAside?.question;
      if (aside !== "offtopic") {
        leadIn = copy.aside[aside];
      } else if (offTopicRun >= 2) {
        // They meant it. Stop asking - pressing a third time is nagging.
        leadIn = copy.offTopicLetGo;
        question = undefined;
      } else {
        leadIn = copy.aside.offtopic;
      }
      const line = question ? `${leadIn} ${question}` : leadIn;

      return await respond({
        reply: await say(line),
        speech: speakable(spoken, leadIn, question),
        phase: "asking",
        slots: { ...(pendingAside?.slots ?? before), offTopic: offTopicRun },
        products: [],
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    // A CHALLENGE TO THE ROUTINE IS A CONVERSATION, NOT A TANGENT.
    //
    // "Why that one?" is answered with the actual reasoning behind the pick,
    // "I don't like it" swaps the product for the next-best that clears the
    // same checks, and "do you have any hair serum?" is answered about that
    // product — found and swapped in, sold out, or honestly not stocked. All
    // of these used to bounce: the first two off the tangent classifier, the
    // last into a verbatim re-read of the routine. A new concern outranks
    // every one of them: that sentence is about the new thing.
    if ((followup || productQuery || grievance || originPref) && !newConcern) {
      const tenantF = await getTenantBySlug(input.tenantSlug);
      if (tenantF) {
        const profileF = slotsToProfile(before, input.sessionId);
        const safetyF = runSafetyTriage(profileF);
        const productsF = await catalogueForMarket(input.tenantSlug, input.market);
        const disliked = new Set(before.dislikedIds ?? []);
        // The routine being argued with must be rebuilt by the SAME builder
        // that produced it. This always used the face builder, so a hair
        // shopper saying "I don't like the oil" was matched against a face
        // routine with no oil in it — and asked "which one?" with examples
        // ('the cleanser', 'the serum') from steps that were never on their
        // screen.
        const hairF = areaRoute(before.bodyArea) === "hair" || isHairConcern(before.mainConcern ?? "");
        const bodyF = areaRoute(before.bodyArea) === "body";
        const build = (
          exclude: Set<string>,
          pins: string[] | undefined = before.pinnedIds,
          brands: string[] | undefined = before.dislikedBrands,
          // Defaults to the STANDING preference: `current` must mirror the
          // screen the shopper is looking at. A preference stated THIS turn
          // is passed explicitly by the branches that apply it.
          origin: "korean" | "french" | undefined = before.preferredOrigin,
        ): ReturnType<typeof routineItemToProduct>[] => {
          const available = productsF.filter(
            (product) =>
              !exclude.has(product.id) &&
              !blockedByBrand(product.name, brands) &&
              (!origin || product.originBucket === origin),
          );
          const built = hairF
            ? pickHairProducts(available, before.mainConcern ?? "", profileF, tenantF.id, safetyF)
            : bodyF
              ? pickBodyProducts(available, before.mainConcern ?? "", profileF, tenantF.id, safetyF)
              : buildRecommendations({
                  tenantId: tenantF.id,
                  profile: profileF,
                  safety: safetyF,
                  products: available,
                  sponsoredEnabled: true,
                }).items.map(routineItemToProduct);
          return applyPins(built, pins, productsF, profileF, tenantF.id, safetyF);
        };
        // A NAMED PRODUCT OUTRANKS THE SWAP READING OF THE SAME SENTENCE —
        // but only when the catalogue actually matches; "do you have
        // something else" still falls through to the swap flow below.
        if (productQuery) {
          const match = findProductByQuery(productsF, productQuery);
          // Asked before any routine exists — the opening line, or while a
          // safety question is open. Answer it, keep the product, and get on
          // with the interview that decides what goes around it.
          if (match && !before.gaveRoutine) {
            const soldOutEarly = await soldOutProductIds([{ id: match.id, url: match.url }], STOCK_BUDGET_MS);
            const pendingEarly = nextQuestion(before, lang);
            const question = pendingEarly?.question ?? copy.askConcern;
            if (soldOutEarly.has(match.id)) {
              return await respond({
                reply: await say(`${copy.productSoldOut(match.name)} ${question}`),
                speech: speakable(spoken, copy.productSoldOut(match.name), question),
                phase: "asking",
                slots: pendingEarly?.slots ?? before,
                products: [],
                language: spoken,
                rtl: isRtl(spoken),
              });
            }
            if (!passesHardFilters(match, profileF, tenantF.id, safetyF)) {
              return await respond({
                reply: await say(`${copy.productBlocked(match.name)} ${question}`),
                speech: speakable(spoken, copy.productBlocked(match.name), question),
                phase: "asking",
                slots: pendingEarly?.slots ?? before,
                products: [],
                language: spoken,
                rtl: isRtl(spoken),
              });
            }
            const pinnedEarly = [...(before.pinnedIds ?? []).filter((id) => id !== match.id), match.id];
            return await respond({
              reply: await say(`${copy.productHere(match.name)} ${question}`),
              speech: speakable(spoken, copy.productHere(match.name), question),
              phase: "asking",
              slots: { ...(pendingEarly?.slots ?? before), pinnedIds: pinnedEarly },
              products: [pinnedItem(match)],
              language: spoken,
              rtl: isRtl(spoken),
            });
          }
          if (match) {
            const current = build(disliked);
            const already = current.find((item) => item.id === match.id);
            if (already) {
              // It's on their screen. Defend it rather than re-adding it.
              return await respond({
                reply: await say(copy.whyThis(already.name, already.reason, already.expectedResults)),
                phase: "result",
                slots: before,
                products: [],
                language: spoken,
                rtl: isRtl(spoken),
              });
            }
            const soldOut = await soldOutProductIds([{ id: match.id, url: match.url }], STOCK_BUDGET_MS);
            if (soldOut.has(match.id)) {
              return await respond({
                reply: await say(copy.productSoldOut(match.name)),
                phase: "result",
                slots: before,
                products: [],
                language: spoken,
                rtl: isRtl(spoken),
              });
            }
            if (!passesHardFilters(match, profileF, tenantF.id, safetyF)) {
              return await respond({
                reply: await say(copy.productBlocked(match.name)),
                phase: "result",
                slots: before,
                products: [],
                language: spoken,
                rtl: isRtl(spoken),
              });
            }
            const pinned = [...(before.pinnedIds ?? []).filter((id) => id !== match.id), match.id];
            const replaced = current.find(
              (item) => item.step === routineStep(match) && item.id !== match.id,
            );
            const rebuilt = await inStockOnly(build(disliked, pinned));
            return await respond({
              reply: await say(
                replaced
                  ? copy.productSwappedIn(match.name, replaced.name)
                  : copy.productAdded(match.name, slotLabelFor(routineStep(match))),
              ),
              phase: "result",
              slots: { ...before, pinnedIds: pinned, lastRoutine: rebuilt.map((item) => item.id) },
              products: rebuilt,
              language: spoken,
              rtl: isRtl(spoken),
            });
          }
          if (!followup) {
            // Before a routine exists the interview still has somewhere to go:
            // answer honestly, then carry on with the open question.
            const pendingMiss = before.gaveRoutine ? null : nextQuestion(before, lang);
            return await respond({
              reply: await say(
                pendingMiss ? `${copy.productNotStocked} ${pendingMiss.question}` : copy.productNotStocked,
              ),
              speech: pendingMiss
                ? speakable(spoken, copy.productNotStocked, pendingMiss.question)
                : speakable(spoken, "", copy.productNotStocked),
              phase: pendingMiss ? "asking" : "result",
              slots: pendingMiss?.slots ?? before,
              products: [],
              language: spoken,
              rtl: isRtl(spoken),
            });
          }
        }

        // The debate is about the routine ON SCREEN — the stock filter has
        // already hidden what cannot be bought, and matching a dislike
        // against an invisible product produced a refusal about a product
        // the shopper had never seen.
        const current = followup || grievance ? await inStockOnly(build(disliked)) : [];

        // "IT'S STILL THERE." The shopper says the routine still holds what
        // they rejected. Believe them: re-read the sentence for a brand or
        // product word, apply every exclusion again, and answer with either
        // the apology and the fix, or proof that the screen is clean.
        if (grievance) {
          const complaint = readBrandComplaint(input.utterance, current, false);
          // "On the website I can still see Ordinary Multipeptide Hair
          // Serum" is not about the routine — it names a product the store
          // sells and the advisor refused to use. Find it and use it.
          if (!complaint) {
            const namedTokens = input.utterance
              .toLowerCase()
              .split(/[^a-z0-9\u0600-\u06ff]+/)
              .filter((token) => token.length >= 4 && !BRAND_COMPLAINT_STOPWORDS.has(token));
            const named = namedTokens.length ? findProductByQuery(productsF, namedTokens) : null;
            if (
              named &&
              !current.some((item) => item.id === named.id) &&
              passesHardFilters(named, profileF, tenantF.id, safetyF)
            ) {
              const soldOutNamed = await soldOutProductIds([{ id: named.id, url: named.url }], STOCK_BUDGET_MS);
              if (!soldOutNamed.has(named.id)) {
                const pinnedNow = [...(before.pinnedIds ?? []).filter((id) => id !== named.id), named.id];
                const replacedNow = current.find(
                  (item) => item.step === routineStep(named) && item.id !== named.id,
                );
                const rebuiltNow = await inStockOnly(build(disliked, pinnedNow));
                return await respond({
                  reply: await say(
                    replacedNow
                      ? copy.productSwappedIn(named.name, replacedNow.name)
                      : copy.productAdded(named.name, slotLabelFor(routineStep(named))),
                  ),
                  phase: "result",
                  slots: { ...before, pinnedIds: pinnedNow, lastRoutine: rebuiltNow.map((item) => item.id) },
                  products: rebuiltNow,
                  language: spoken,
                  rtl: isRtl(spoken),
                });
              }
            }
          }
          let brands = before.dislikedBrands;
          if (complaint) {
            brands = [...(brands ?? []).filter((token) => token !== complaint.token), complaint.token];
            complaint.hits.forEach((hit) => disliked.add(hit.id));
          }
          const rebuilt = await inStockOnly(build(disliked, before.pinnedIds, brands));
          const ids = rebuilt.map((item) => item.id);
          const unchanged =
            before.lastRoutine?.length === ids.length && before.lastRoutine.every((id, index) => id === ids[index]);
          const line = unchanged ? copy.checkedClean : copy.youAreRight;
          return await respond({
            reply: await say(line),
            speech: speakable(spoken, "", line),
            phase: "result",
            slots: {
              ...before,
              dislikedIds: disliked.size ? [...disliked] : before.dislikedIds,
              dislikedBrands: brands,
              lastRoutine: unchanged ? before.lastRoutine : ids,
            },
            products: unchanged ? [] : rebuilt,
            language: spoken,
            rtl: isRtl(spoken),
          });
        }

        // "ONLY KOREAN BRANDS PLEASE" — a standing preference. The registry
        // knows each product's origin; from here every rebuild honours it.
        if (originPref && !followup) {
          const rebuilt = await inStockOnly(build(disliked, before.pinnedIds, before.dislikedBrands, originPref));
          return await respond({
            reply: await say(rebuilt.length ? copy.originOnly(originPref) : copy.noProducts),
            speech: rebuilt.length ? speakable(spoken, "", copy.originOnly(originPref)) : undefined,
            phase: "result",
            slots: {
              ...before,
              preferredOrigin: originPref,
              lastRoutine: rebuilt.length ? rebuilt.map((item) => item.id) : before.lastRoutine,
            },
            products: rebuilt,
            language: spoken,
            rtl: isRtl(spoken),
          });
        }

        if (followup && current.length) {
          // A rejected BRAND leaves whole. "I don't like laroche, only Korean
          // brands" used to swap ONE product — for another La Roche-Posay.
          if (followup === "swap") {
            const complaint = readBrandComplaint(input.utterance, current, true);
            if (complaint) {
              const brands = [
                ...(before.dislikedBrands ?? []).filter((token) => token !== complaint.token),
                complaint.token,
              ];
              complaint.hits.forEach((hit) => disliked.add(hit.id));
              const rebuilt = await inStockOnly(
                build(disliked, before.pinnedIds, brands, originPref ?? before.preferredOrigin),
              );
              return await respond({
                reply: await say(copy.brandDropped),
                speech: speakable(spoken, "", copy.brandDropped),
                phase: "result",
                slots: {
                  ...before,
                  dislikedIds: [...disliked],
                  dislikedBrands: brands,
                  ...(originPref ? { preferredOrigin: originPref } : {}),
                  lastRoutine: rebuilt.map((item) => item.id),
                },
                products: rebuilt,
                language: spoken,
                rtl: isRtl(spoken),
              });
            }
          }
          const target = matchRoutineItem(input.utterance, current);

          if (followup === "why") {
            const reply = target
              ? copy.whyThis(target.name, target.reason, target.expectedResults)
              : copy.whyAll(current.slice(0, 3).map((item) => `${item.slot}: ${item.reason}`).join(" "));
            return await respond({
              reply: await say(reply),
              phase: "result",
              slots: before,
              products: [],
              language: spoken,
              rtl: isRtl(spoken),
            });
          }

          if (!target) {
            const whichLine = copy.whichSwap(current.map((item) => item.slot));
            return await respond({
              reply: await say(whichLine),
              speech: speakable(spoken, "", whichLine),
              phase: "result",
              slots: before,
              products: [],
              language: spoken,
              rtl: isRtl(spoken),
            });
          }

          disliked.add(target.id);
          // A disliked product loses its pin: asked-for-by-name ends the
          // moment they say they don't want it.
          const pinsAfter = (before.pinnedIds ?? []).filter((id) => id !== target.id);
          const rebuiltAll = build(disliked, pinsAfter);
          const rebuilt = await inStockOnly(rebuiltAll);
          const replacement = rebuilt.find((item) => item.step === target.step && item.id !== target.id);
          if (!replacement) {
            // The dislike is NOT persisted: excluding the only product that
            // fits would silently drop the step from every later rebuild.
            // And the refusal tells the truth: an alternative that exists but
            // is out of stock is a different sentence from "there is nothing".
            const hadAlternative = rebuiltAll.some(
              (item) => item.step === target.step && item.id !== target.id,
            );
            return await respond({
              reply: await say(hadAlternative ? copy.swapSoldOut : copy.swapNone),
              phase: "result",
              slots: before,
              products: [],
              language: spoken,
              rtl: isRtl(spoken),
            });
          }
          return await respond({
            reply: await say(copy.swapped(target.name, replacement.name)),
            phase: "result",
            slots: {
              ...before,
              dislikedIds: [...disliked],
              pinnedIds: pinsAfter.length ? pinsAfter : undefined,
              lastRoutine: rebuilt.map((item) => item.id),
            },
            products: rebuilt,
            language: spoken,
            rtl: isRtl(spoken),
          });
        }
      }
    }

    // A topic switch bypasses the answer-parsing entirely: the utterance is not
    // an answer to any open question, it is the opening line of the next one.
    let slots: AgentSlots = newConcern
      ? beginConcern(before, newConcern)
      : before.awaitingPhotoContext
        ? updateSlots({ ...before, mainConcern: before.photoDescription ?? "skin from photo", askedBodyArea: true, awaitingPhotoContext: false }, input.utterance, lang)
        : retry && !before.gaveRoutine && !nextQuestion(before, lang) ? { ...before } : updateSlots(before, input.utterance, lang);

    // When a real model is configured, let it read anything the deterministic
    // patterns missed - but only for non-safety slots. Pregnancy and allergies
    // stay with the explicit parser so a model can never assert them.
    //
    // Only on the opening description. Later turns are short answers ("yes",
    // "oily") that the patterns already handle, and calling the model on every
    // one of them added a round trip per turn for nothing.
    //
    // It runs alongside the empathy call rather than before it. Both are opening
    // -turn enrichments of the same sentence and neither needs the other's
    // answer, so waiting for one and then the other doubled the pause on the
    // very first thing the shopper says.
    const firstDescription = !before.mainConcern && Boolean(slots.mainConcern);
    const [intake, openingReaction] = await Promise.all([
      RICH_REPLIES && firstDescription && !slots.skinType
        ? withBudget(
            getLLMProvider().summarizeIntake([{ role: "user", content: input.utterance }]),
            ENRICHMENT_BUDGET_MS,
            null,
            "summarizeIntake",
          )
        : Promise.resolve(null),
      empathise(input.utterance, lang, firstDescription),
    ]);
    if (firstDescription && !slots.skinType) {
      const guess = typeof intake?.skinType === "string" ? extractSkinType(intake.skinType) : undefined;
      if (guess) slots = { ...slots, skinType: guess };
    }
    // Nothing new was understood from a non-empty answer -> we are about to ask
    // the same question again, so acknowledge the mishearing.
    let misheard =
      Boolean(input.utterance.trim()) && JSON.stringify(before) === JSON.stringify(slots);

    // The patterns could not place this answer. THIS is where the model earns
    // its round trip — and only here, so "oily" or "no" still costs nothing.
    //
    // Regexes will never cover every way a person can say something senseless:
    // "I have horns" was absorbed as a failed skin-type answer and "I am
    // breastfeeding goat" set a safety slot, because both contain words the
    // patterns recognise. A reader that understands the sentence catches what a
    // vocabulary cannot.
    const unplacedAnswer = Boolean(input.utterance.trim()) && (
      misheard || (slots.misses ?? 0) > (before.misses ?? 0) ||
      (!before.skinTypeUnknown && Boolean(slots.skinTypeUnknown)) ||
      (!before.bodyAreaUnknown && Boolean(slots.bodyAreaUnknown)) ||
      (Boolean(before.mainConcern) && !newConcern && slots.mainConcern !== before.mainConcern)
    );
    if (unplacedAnswer && !retry) {
      unplaced = true;
      const provider = getLLMProvider();
      const asked = nextQuestion(before, lang)?.question ?? copy.askConcern;
      const reading = await withBudget(
        provider.readAnswer(asked, input.utterance),
        READING_BUDGET_MS,
        UNREADABLE_ANSWER,
        "readAnswer",
      );

      // Escalation only ever tightens: the model can raise a concern the
      // patterns missed, never wave one through.
      if (reading.needsClinician) {
        return await respond({
          reply: await say(escalationMessage(lang)),
          phase: "referral",
          slots: referredSlots(before, "REFER_CLINIC"),
          products: [],
          safetyLevel: "REFER_CLINIC",
          language: spoken,
          rtl: isRtl(spoken),
        });
      }

      // A skin type it read plainly is worth keeping; it only sharpens ranking.
      if (reading.skinType && !slots.skinType) {
        slots = { ...slots, skinType: reading.skinType, misses: 0 };
        misheard = false;
      } else if (!reading.makesSense || !reading.onTopic) {
        const leadIn = reading.onTopic ? copy.didNotFollow : copy.aside.offtopic;
        const question = nextQuestion(slots, lang);
        return await respond({
          reply: await say(question ? `${leadIn} ${question.question}` : leadIn),
          speech: speakable(spoken, leadIn, question?.question),
          phase: "asking",
          slots: question?.slots ?? slots,
          products: [],
          language: spoken,
          rtl: isRtl(spoken),
        });
      }
    }

    // A CHILD'S AGE STOPS THE SALE.
    //
    // "My neighbor's daughter has dandruff" / "She's four years old" ended with
    // the four-year-old treated as a tangent and the routine built anyway. The
    // triage has always had an under-18 rule, and nothing ever gave it an age,
    // so it could not fire. This is that rule, reachable.
    if (isChild(slots.ageYears)) {
      return await respond({
        reply: await say(childCopy(slots.ageYears!, lang, Boolean(slots.forSomeoneElse))),
        phase: "referral",
        slots,
        products: [],
        safetyLevel: "REFER_CLINIC",
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    // Intimate skin never reaches the product engine. Asked about often and
    // answered badly everywhere, so the reply says so plainly, without
    // embarrassment, and sends them to someone who can actually look.
    if (slots.bodyArea === "intimate") {
      return await respond({
        reply: await say(copy.intimateArea),
        phase: "referral",
        slots: referredSlots(slots, "REFER_CLINIC"),
        products: [],
        safetyLevel: "REFER_CLINIC",
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    // Still gathering the required intake -> ask the next question.
    const pending = nextQuestion(slots, lang);
    if (pending) {
      slots = pending.slots;
      // If they answered a question we hadn't asked yet, say so before asking
      // again - otherwise repeating the question reads as if we ignored them.
      const learned = summariseSlots(
        {
          skinType: before.skinType ? undefined : slots.skinType,
          pregnantOrBreastfeeding:
            before.pregnantOrBreastfeeding === undefined ? slots.pregnantOrBreastfeeding : undefined,
          allergies: before.allergies === undefined ? slots.allergies : undefined,
        },
        lang,
      );
      // Acknowledge the opening concern in the agent's own words. Echoing the
      // raw transcript is what made "I am a mad" insulting, so only a concern
      // we parsed into the profile is reflected back. An opening that names
      // TWO concerns ("hair dandruff and acne on my face") is told the plan —
      // one at a time, hair first — or the second one sounds ignored and the
      // shopper repeats themselves at the safety question.
      const dualOpening =
        !before.mainConcern &&
        Boolean(slots.mainConcern) &&
        isHairConcern(slots.mainConcern ?? "") &&
        FACE_CONCERN.test(slots.mainConcern ?? "");
      const openingConcern = dualOpening
        ? copy.twoThings
        : !before.mainConcern && slots.mainConcern && slots.mainConcern.length <= 60
          ? copy.heardConcern()
          : "";
      // React to what was said before asking the next thing. "I have a rash"
      // used to be met with a flat "Got it." and a question about whether the
      // shopper's skin is oily; a person would have said they were sorry first.
      // A condolence outranks the ordinary reaction: somebody who mentioned a
      // bereavement or an accident alongside their concern should hear that
      // first, not "Got it."
      // A switched concern gets its own welcome; the shopper just heard the
      // routine and is asking about the next thing, not repeating themselves.
      const reaction = misheard ? "" : newConcern ? copy.nextConcern : sorrow ? sorrowLead(sorrow, lang) : openingReaction;
      const acknowledgement = learned ? copy.understood(learned) : openingConcern;
      const leadIn = misheard
        ? copy.repeat
        : [reaction, reaction && !learned ? "" : acknowledgement].filter(Boolean).join(" ");
      const prefix = leadIn ? `${leadIn} ` : "";
      // Never repeat the transcript back: speech-to-text mistakes ("I'm a man"
      // -> "I am a mad") turn a friendly echo into an insult.
      return await respond({
        reply: await say(`${prefix}${pending.question}`),
        speech: speakable(spoken, prefix, pending.question),
        phase: "asking",
        slots,
        products: [],
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    // We have everything -> run the real safety + recommendation pipeline.
    const tenant = await getTenantBySlug(input.tenantSlug);
    if (!tenant) return jsonError("Tenant not found.", 404);

    const profile = slotsToProfile(slots, input.sessionId);
    const safety = runSafetyTriage(profile);

    if (!safety.recommendationAllowed) {
      return await respond({
        reply: await say(referralLine(safety.referralMessage) ?? copy.noProducts),
        phase: "referral",
        slots: referredSlots(slots, safety.level),
        products: [],
        safetyLevel: safety.level,
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    const products = await catalogueForMarket(input.tenantSlug, input.market);
    const where = areaRoute(slots.bodyArea);

    // An allergy named this turn is read back whichever routine follows. It was
    // only ever said on the face path, so a shopper who answered "I do have
    // peanut allergy" and got a hair routine was given no sign it had been
    // heard at all.
    const namedAllergies = before.allergies === undefined && slots.allergies?.length ? slots.allergies : null;
    const heard = namedAllergies ? `${copy.avoiding(namedAllergies)} ` : "";

    // A swapped-away product stays away here too. The face plan carries this
    // through excludeProductIds; the hair and body pickers read the catalogue
    // directly, so without this a "make it stronger" after a swap brought the
    // disliked product straight back.
    const dislikedNow = new Set(slots.dislikedIds ?? []);
    const pickable = products.filter(
      (product) =>
        !dislikedNow.has(product.id) &&
        !blockedByBrand(product.name, slots.dislikedBrands) &&
        (!slots.preferredOrigin || product.originBucket === slots.preferredOrigin),
    );

    // Hair and scalp concerns don't fit the face-routine slot model, so match
    // them directly against the catalogue instead of building an AM/PM routine.
    // If the merchant stocks nothing suitable we say so rather than selling a
    // face routine for dandruff.
    // A switched concern opens with its welcome; and a fresh routine ends by
    // holding the door open — "anything else?" is what keeps this a
    // conversation instead of a vending machine.
    const switchLead = newConcern ? `${copy.nextConcern} ` : "";

    if (where === "hair" || isHairConcern(slots.mainConcern ?? "")) {
      const hairMatches = await inStockOnly(
        applyPins(
          pickHairProducts(pickable, slots.mainConcern ?? "", profile, tenant.id, safety),
          slots.pinnedIds,
          products,
          profile,
          tenant.id,
          safety,
        ),
      );
      // The face path has said "same 3 steps — tell me what you'd change"
      // instead of re-reading itself for a while; the hair path read the
      // identical routine out loud every time anything fell through to it.
      const keptForHair = await keptRoutineItems(slots, pickable, profile, tenant.id, safety);
      const hairCombined = [
        ...keptForHair.filter((item) => !hairMatches.some((match) => match.id === item.id)),
        ...hairMatches,
      ];
      const hairIds = hairCombined.map((match) => match.id);
      const sameHair =
        Boolean(before.gaveRoutine) &&
        before.lastRoutine?.length === hairIds.length &&
        before.lastRoutine.every((id, index) => id === hairIds[index]);
      const hairLine = `${switchLead}${heard}${copy.hairResult(hairMatches.length)}`;
      return await respond({
        reply: await say(
          !hairMatches.length
            ? copy.noHairProducts
            : sameHair
              ? copy.sameAgain(hairMatches.length)
              : `${hairLine} ${copy.anythingElse}`,
        ),
        speech:
          hairMatches.length && !sameHair
            ? speakParts(spoken, switchLead, heard, copy.hairResult(hairMatches.length), copy.anythingElse)
            : undefined,
        phase: hairMatches.length ? "result" : "referral",
        slots: { ...slots, gaveRoutine: true, lastRoutine: hairIds },
        safetyLevel: safety.level,
        language: spoken,
        rtl: isRtl(spoken),
        products: hairCombined,
      });
    }

    // Knuckles, elbows, underarms, feet. A face routine is the wrong answer
    // here and saying so is better than selling one: the products are formulated
    // for facial skin, and body skin is thicker and behaves differently.
    if (where === "body") {
      const area = areaLabel(slots.bodyArea as BodyArea, lang);
      const bodyMatches = await inStockOnly(
        applyPins(
          pickBodyProducts(pickable, slots.mainConcern ?? "", profile, tenant.id, safety),
          slots.pinnedIds,
          products,
          profile,
          tenant.id,
          safety,
        ),
      );
      const bodyIds = bodyMatches.map((match) => match.id);
      const sameBody =
        Boolean(before.gaveRoutine) &&
        before.lastRoutine?.length === bodyIds.length &&
        before.lastRoutine.every((id, index) => id === bodyIds[index]);
      const bodyLine = `${switchLead}${heard}${copy.bodyResult(bodyMatches.length, area)}`;
      return await respond({
        reply: await say(
          !bodyMatches.length
            ? copy.noBodyProducts(area)
            : sameBody
              ? copy.sameAgain(bodyMatches.length)
              : `${bodyLine} ${copy.anythingElse}`,
        ),
        speech:
          bodyMatches.length && !sameBody
            ? speakParts(spoken, switchLead, heard, copy.bodyResult(bodyMatches.length, area), copy.anythingElse)
            : undefined,
        phase: bodyMatches.length ? "result" : "referral",
        slots: { ...slots, gaveRoutine: true, lastRoutine: bodyIds },
        safetyLevel: safety.level,
        language: spoken,
        rtl: isRtl(spoken),
        products: bodyMatches,
      });
    }

    const plan = {
      tenantId: tenant.id,
      profile,
      safety,
      // Disliked products and brands are gone from the LIST, not just the
      // exclusion set — the sold-out rebuild overwrites excludeProductIds,
      // and an exclusion that lives in the list cannot be overwritten.
      products: pickable,
      sponsoredEnabled: true,
      // A swapped-away product stays away, whatever else changes later.
      excludeProductIds: new Set(slots.dislikedIds ?? []),
    };
    // The stock check and the model's phrasing of the result are independent,
    // and each used to wait for the other. Run them together: the turn now
    // costs the slower of the two rather than the sum.
    //
    // The explanation names products, so it is only usable if the stock check
    // did not swap any of them out. A rebuild is rare, and the deterministic
    // copy it falls back to was always going to be correct.
    const provider = getLLMProvider();
    const usingRealModel = (provider.lastUsedId ?? provider.id) !== "mock";
    const draftRoutine = buildRecommendations(plan);
    const [{ routine: recommendation, rebuilt }, explanation] = await Promise.all([
      inStockRoutine(plan, draftRoutine),
      RICH_REPLIES && usingRealModel && lang === "en" && draftRoutine.items.length
        ? withBudget(provider.explainRecommendations(profile, draftRoutine, safety), EXPLAIN_BUDGET_MS, "", "explainRecommendations")
        : Promise.resolve(""),
    ]);

    if (!recommendation.items.length) {
      return await respond({
        reply: await say(copy.noProducts),
        phase: "result",
        slots,
        products: [],
        safetyLevel: safety.level,
        language: spoken,
        rtl: isRtl(spoken),
      });
    }

    const faceOwn = applyPins(
      recommendation.items.map(routineItemToProduct),
      slots.pinnedIds,
      products,
      profile,
      tenant.id,
      safety,
    );
    const keptForFace = await keptRoutineItems(slots, pickable, profile, tenant.id, safety);
    const faceItems = [
      ...keptForFace.filter((item) => !faceOwn.some((own) => own.id === item.id)),
      ...faceOwn,
    ];
    const count = faceOwn.length;
    const routineIds = faceItems.map((item) => item.id);

    // Did anything we just did actually change what they are looking at? The
    // routine that was on screen is carried in the slots, so this is an exact
    // comparison rather than a guess — and it is what stops the advisor reading
    // the identical sentence out a second time.
    const sameAsBefore =
      Boolean(before.gaveRoutine) &&
      before.lastRoutine?.length === routineIds.length &&
      before.lastRoutine.every((id, index) => id === routineIds[index]);

    // Which adjustment, if any, this turn applied.
    const adjusted: "fuller" | "simpler" | "gentler" | null = !before.gaveRoutine
      ? null
      : Boolean(slots.gentle) && !before.gentle
        ? "gentler"
        : slots.routineShape !== before.routineShape
          ? slots.routineShape === "full"
            ? "fuller"
            : "simpler"
          : null;

    // If the shopper volunteered everything up front we never asked a question,
    // so restate what was understood before recommending - otherwise jumping
    // straight to products reads as if it ignored them.
    const understood = summariseSlots(slots, lang);
    const skippedAhead = !before.askedSkinType && !before.askedPregnancy && !before.askedAllergies;
    // An allergy just named is the one thing that has to be repeated back.
    // "yes salicylic acid" went straight to "here's your routine", which gives
    // the shopper no way of knowing it was heard — and it is precisely the
    // answer they need to know was heard.
    const preface = heard || (skippedAhead && understood ? `${copy.understood(understood)} ` : "");

    let spokenReply: string;
    let resultParts: string[] | undefined;
    if (sameAsBefore) {
      // Nothing moved. Say so, instead of replaying the same line at them.
      spokenReply = adjusted === "fuller" ? copy.nothingStronger : copy.sameAgain(count);
    } else if (adjusted) {
      // Name the change. "Here's a simple routine with 4 products" after a
      // request for something stronger reads as if nobody was listening.
      spokenReply =
        adjusted === "fuller" && before.gentle
          ? copy.adjusted.fullerAfterGentle(count)
          : copy.adjusted[adjusted](count);
    } else {
      // A photo earns the six-week handoff: confident about what was seen,
      // honest about when to stop trusting a shop's eyes and see a real one.
      const photoNote = slots.sawPhoto ? ` ${copy.photoNote}` : "";
      spokenReply = `${switchLead}${preface}${copy.result(count)}${photoNote}`;
      resultParts = speakParts(
        spoken,
        switchLead,
        preface,
        copy.result(count),
        slots.sawPhoto ? copy.photoNote : undefined,
        copy.anythingElse,
      );
      // The model's phrasing names products, so it is only safe to use when the
      // stock check left the routine alone. It is also re-run through the safety
      // gate, and dropped if it drifts.
      if (
        !rebuilt &&
        explanation.trim() &&
        validateAssistantTextForSafety(explanation, safety).recommendationAllowed
      ) {
        spokenReply = `${switchLead}${preface}${shorten(explanation, 420)}`;
        resultParts = speakParts(spoken, spokenReply, copy.anythingElse);
      }
    }

    if (before.gaveRoutine && !sameAsBefore) {
      const removed = (before.lastRoutine ?? []).filter(id => !routineIds.includes(id)).map(id => products.find(product => product.id === id)?.name ?? id);
      const added = faceItems.filter(item => !before.lastRoutine?.includes(item.id)).map(item => item.name);
      const changes = lang === "ar"
        ? [removed.length ? `أُزيل: ${removed.join("، ")}.` : "", added.length ? `أُضيف: ${added.join("، ")}.` : ""]
        : [removed.length ? `Removed: ${removed.join(", ")}.` : "", added.length ? `Added: ${added.join(", ")}.` : ""];
      spokenReply = `${spokenReply} ${changes.filter(Boolean).join(" ")}`;
      resultParts = undefined;
    }
    if (slots.pregnantOrBreastfeeding) {
      spokenReply = `${spokenReply} ${pregnancyRoutineNote[lang]}`;
      if (resultParts) resultParts.push(pregnancyRoutineNote[lang]);
    }

    // A fresh routine ends with the door held open. The same-again and
    // adjusted lines already close with their own invitations.
    const freshRoutine = !sameAsBefore && !adjusted;
    return await respond({
      reply: await say(freshRoutine ? `${spokenReply} ${copy.anythingElse}` : spokenReply),
      speech: freshRoutine ? resultParts : undefined,
      phase: "result",
      slots: { ...slots, gaveRoutine: true, lastRoutine: routineIds },
      safetyLevel: safety.level,
      language: spoken,
      rtl: isRtl(spoken),
      products: faceItems,
      disclosure: recommendation.disclosureText,
    });
  } catch (error) {
    if (error instanceof RequestValidationError) return jsonError(error.message);
    throw error;
  } finally {
    activeRead?.cancel();
  }
}

/**
 * A routine containing nothing the storefront refuses to sell.
 *
 * A shopper reached checkout with a cleanser the shop then removed from their
 * cart as SOLD OUT. The catalogue's `inStock` flag was not wrong so much as
 * old — it is written at sync time and the merchant sells out between syncs.
 *
 * Sold-out items are excluded and the routine is REBUILT rather than trimmed,
 * so the next-best cleanser takes the missing cleanser's place instead of the
 * shopper being handed a routine with no cleanser in it. Bounded to three
 * attempts; the availability lookups are cached, so the later passes are
 * usually free.
 */
async function inStockRoutine(
  base: Parameters<typeof buildRecommendations>[0],
  routine: ReturnType<typeof buildRecommendations>,
) {
  if (!routine.items.length) return { routine, rebuilt: false };

  const soldOut = await soldOutProductIds(
    routine.items.map((item) => ({ id: item.product.id, url: item.product.url })),
    STOCK_BUDGET_MS,
  );
  if (!soldOut.size) return { routine, rebuilt: false };

  // One rebuild, not a loop. Verifying the replacements too meant up to three
  // sequential round trips to the storefront on the slowest turn in the whole
  // conversation; a second sold-out product in the same routine is rare, and
  // the cost of missing it is one dud card, not a broken routine.
  return { routine: buildRecommendations({ ...base, excludeProductIds: soldOut }), rebuilt: true };
}

/**
 * How long the reply may wait on anything optional.
 *
 * Every one of these had a budget generous enough to be invisible on a fast
 * network and ruinous on a slow one — and they ran one after another, so the
 * turn that produces a routine could spend seven seconds before saying a word.
 * The deterministic answer is ready immediately in every case; these numbers
 * are how long it is worth holding it back for something better.
 */
const STOCK_BUDGET_MS = 500;
const EXPLAIN_BUDGET_MS = 1300;
const READING_BUDGET_MS = 2500;
const ENRICHMENT_BUDGET_MS = 800;

/**
 * Whether the optional model enrichments run at all.
 *
 * Three of them exist: a model-written reaction to the opening line, a model
 * reading of the intake, and a model phrasing of the result. Each is a nicety
 * over an answer the deterministic backbone already has — and each costs twice.
 * Once for the call, and again because what a model writes is unique, so the
 * speech API has to synthesise it from scratch while the shopper waits. The
 * fixed copy is already in their browser.
 *
 * Off by default. `ADVISOR_RICH_REPLIES=1` turns them back on for anyone who
 * would rather have the phrasing than the seconds.
 *
 * The one model call NOT gated here is `readAnswer`, which decides whether an
 * utterance was nonsense. That one earns its round trip: it only runs when the
 * parser could not place the answer at all, and it is the difference between
 * "I have horns" being questioned and being absorbed as a skin type.
 */
const RICH_REPLIES = process.env.ADVISOR_RICH_REPLIES === "1";

/** The same check for the hair and body lists, which are picked, not built. */
async function inStockOnly<T extends { id: string; url: string }>(picks: T[]): Promise<T[]> {
  if (!picks.length) return picks;
  const soldOut = await soldOutProductIds(picks);
  return soldOut.size ? picks.filter((pick) => !soldOut.has(pick.id)) : picks;
}

/**
 * The sentence a person would say before getting on with the question.
 *
 * The deterministic reaction covers the cases worth being sure about — pain,
 * frustration, embarrassment, worry — and returns nothing when the utterance
 * carries no feeling, because inventing sympathy for "I want a glow routine"
 * is worse than saying "Got it.".
 *
 * When a model is configured it gets one attempt at something better, on the
 * opening turn only: that is where warmth is worth a round trip, and later
 * turns are one-word answers with no feeling in them. Whatever it writes is
 * checked for questions, advice, products and diagnoses before it is used.
 */
async function empathise(utterance: string, lang: AgentLang, opening: boolean): Promise<string> {
  const deterministic = reactionTo(utterance, lang);
  if (deterministic) return deterministic;
  // English only: the models are not prompted in Arabic, and the authored
  // Arabic reactions above already cover the cases that matter.
  if (!RICH_REPLIES || !opening || lang !== "en" || utterance.trim().split(/\s+/).length < 3) return "";

  const provider = getLLMProvider();
  if ((provider.lastUsedId ?? provider.id) === "mock") return "";

  const safe = { level: "LOW" as const, reasons: [], recommendationAllowed: true };
  const written = await withBudget(
    provider.generateAssistantMessage({
      messages: [
        { role: "system", content: REACTION_PROMPT },
        { role: "user", content: utterance },
      ],
      approvedProducts: [],
      safety: safe,
    }),
    ENRICHMENT_BUDGET_MS,
    "",
    "empathise",
  );

  const reaction = usableReaction(written);
  if (!reaction) return "";
  return validateAssistantTextForSafety(reaction, safe).recommendationAllowed ? reaction : "";
}

/**
 * Splits a reply into the pieces the client should synthesise separately.
 *
 * The trailing question is one of a handful of fixed lines, so on its own it
 * plays from cache the instant it is needed; only the short acknowledgement in
 * front of it has to be generated. Speaking them as one blob meant every turn
 * waited on the speech API for the whole sentence.
 *
 * Skipped when the shopper is speaking a third language, because the reply the
 * client receives is a translation and no longer matches these pieces.
 */
function speakable(spoken: LanguageCode, leadIn: string, question?: string): string[] | undefined {
  if (spoken !== "en" && spoken !== "ar") return undefined;
  if (!question) return undefined;
  const prefix = leadIn.trim();
  return (prefix ? [prefix, question] : [question]).map(normaliseAdvisorText);
}

/**
 * A reply as separately-playable parts.
 *
 * The result turn used to weld its acknowledgement, its result line and its
 * closer into one string: one dynamic part, synthesised whole, every time —
 * the biggest reply in the product paying the biggest pause. Split, all but
 * the short acknowledgement play straight from cache.
 */
function speakParts(spoken: LanguageCode, ...parts: (string | undefined)[]): string[] | undefined {
  if (spoken !== "en" && spoken !== "ar") return undefined;
  const clean = parts.map((part) => part ? normaliseAdvisorText(part) : "").filter(Boolean);
  return clean.length ? clean : undefined;
}

/**
 * A hair routine, in the order it is used.
 *
 * There was no plan here at all: the four best-scoring hair products were
 * returned, so "dandruff" came back as the same Vichy anti-dandruff shampoo in
 * 200ML and 390ML, plus two more shampoos. Every step is optional — a routine
 * that skips what the catalogue cannot fill is honest.
 */
/** Which routine item an utterance is talking about, by product or step name. */
/**
 * The routines already FINISHED in this visit, rebuilt so they stay on
 * screen beside the new one — dandruff products above, acne products below,
 * one cart carrying both.
 */
async function keptRoutineItems(
  slots: AgentSlots,
  products: ProductCatalogItem[],
  profile: IntakeProfileInput,
  tenantId: string,
  safety: SafetyTriage,
): Promise<ReturnType<typeof routineItemToProduct>[]> {
  const kept: ReturnType<typeof routineItemToProduct>[] = [];
  for (const concern of slots.keptConcerns ?? []) {
    const built = isHairConcern(concern)
      ? pickHairProducts(products, concern, profile, tenantId, safety)
      : buildRecommendations({
          tenantId,
          profile: { ...profile, mainConcern: concern },
          safety,
          products,
          sponsoredEnabled: true,
        }).items.map(routineItemToProduct);
    kept.push(...(await inStockOnly(built)));
  }
  return kept;
}

/** True when any rejected brand word matches this product's name. */
function blockedByBrand(name: string, brands: string[] | undefined): boolean {
  return Boolean(brands?.some((token) => nameMatchesBrandToken(name, token)));
}

const BRAND_COMPLAINT_STOPWORDS = new Set([
  "dont", "like", "want", "hate", "avoid", "without", "remove", "drop", "never", "this", "that",
  "these", "those", "only", "just", "please", "brand", "brands", "korean", "japanese", "french",
  "product", "products", "anything", "everything", "with", "from", "more", "again", "still",
  "there", "here", "recommendation", "routine", "saying", "said", "have", "some", "something",
  // Domain words describe every product at once; a complaint naming one of
  // these alone must never evict the whole routine.
  "hair", "skin", "face", "scalp", "body", "the", "and", "for", "you", "your", "added", "list",
  "website", "see", "can", "now", "what", "that", "was", "step", "steps",
]);

/**
 * A brand-level rejection, read against the routine on screen.
 *
 * The token must actually match something being shown — that is what keeps
 * "I don't like the cleanser" a single-product swap (one hit, no brand cue)
 * and makes "I don't like laroche, only korean brands" a brand eviction
 * (several hits, or one hit plus a brand-shaped sentence).
 */
function readBrandComplaint<T extends { id: string; name: string }>(
  utterance: string,
  items: T[],
  requireCue: boolean,
): { token: string; hits: T[] } | null {
  const text = utterance.toLowerCase();
  if (
    requireCue &&
    !/(?:don'?t|do not|dont)\s+(?:like|want|need)|no more|hate|avoid|without|remove|take (?:it |that )?out|get rid of|drop|never/.test(
      text,
    )
  ) {
    return null;
  }
  const tokens = text
    .split(/[^a-z0-9\u0600-\u06ff]+/)
    .filter((token) => token.length >= 3 && !BRAND_COMPLAINT_STOPWORDS.has(token));
  for (const token of tokens) {
    const hits = items.filter((item) => nameMatchesBrandToken(item.name, token));
    if (hits.length >= 2) return { token, hits };
    if (hits.length === 1 && /\b(?:brand|brands|only|all|anything|everything)\b/.test(text)) return { token, hits };
  }
  return null;
}

// Face-side concern words, used only to spot a two-concern opening — the hair
// side is isHairConcern, which routing already trusts.
const FACE_CONCERN =
  /\b(acne|pimples?|breakouts?|blackheads?|dark spots?|dark circles|pigmentation|melasma|wrinkles?|fine lines|redness|rosacea|eczema|blemish(es)?|dull(ness)?|large pores)\b/i;

const STEP_WORDS: Record<string, string[]> = {
  cleanser: ["cleanser", "cleansing", "wash", "الغسول", "غسول"],
  toner: ["toner", "تونر"],
  treatment: ["serum", "treatment", "سيروم", "عناية مركزة", "العناية المركزة"],
  eye: ["eye", "العين", "عناية بمحيط العين"],
  moisturizer: ["moisturiser", "moisturizer", "cream", "المرطب", "مرطب"],
  sunscreen: ["sunscreen", "spf", "sunblock", "واقي"],
  exfoliant: ["exfoliant", "scrub", "peel", "مقشر"],
  mask: ["mask", "ماسك"],
  // The hair steps were missing entirely, so no word a shopper could say
  // pointed at a hair product except its brand name.
  shampoo: ["shampoo", "شامبو"],
  conditioner: ["conditioner", "بلسم"],
  scalp: ["scalp", "فروة"],
  oil: ["oil", "زيت"],
};

function matchRoutineItem<T extends { step: string; slot: string; name: string }>(
  utterance: string,
  items: T[],
): T | null {
  const text = utterance.toLowerCase();
  let best: T | null = null;
  let bestScore = 0;
  for (const item of items) {
    let score = 0;
    for (const word of item.name.toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/)) {
      if (word.length > 2 && text.includes(word)) score += 2;
    }
    for (const word of STEP_WORDS[item.step] ?? []) if (text.includes(word)) score += 3;
    if (item.slot && text.includes(item.slot.toLowerCase())) score += 3;
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : null;
}

/**
 * What a product is for, in one line, without inventing anything.
 *
 * The concern tags are the good answer and 480 of 518 products have them. The
 * ones that do not are makeup and devices — a Huda Beauty gloss, a light
 * therapy mask — and for those the old line read "is meant for ." with the
 * list left empty, which is worse than saying less. So it falls back to the
 * merchant's own description of their own product, and then to the little we
 * hold, rather than to a claim about what it treats.
 */
const DESCRIPTION_SENTENCES = 2;
const MAX_DESCRIBE = 240;

function aboutLine(product: ProductCatalogItem, copy: ReturnType<typeof agentCopy>, lang: AgentLang): string {
  if (product.concernsJson.length) {
    return copy.productAbout(product.name, readableList(product.concernsJson, lang));
  }

  // The first sentence or two only. A merchant's description runs to
  // paragraphs, and this is spoken aloud.
  const description = (product.description ?? "").replace(/\s+/g, " ").trim();
  const sentences = description.match(/[^.!?]+[.!?]+/g)?.slice(0, DESCRIPTION_SENTENCES).join(" ").trim();
  const opening = (sentences || description).slice(0, MAX_DESCRIBE).trim();

  return opening ? copy.productDescribe(product.name, opening) : copy.productBare(product.name);
}

/**
 * The product the shopper is standing in front of, as a card.
 *
 * Same shape the routine builder emits, so the panel renders it with the
 * markup it already has. The routine fields are empty on purpose: this product
 * was not chosen for anybody, it is simply the page they are on, and a
 * "step" or a "reason" would be claiming a recommendation nobody has earned
 * yet — before a single safety question has been asked.
 */
function focusCard(product: ProductCatalogItem) {
  return {
    id: product.id,
    name: product.name,
    brand: product.brand,
    category: product.category,
    price: product.price,
    currency: product.currency,
    imageUrl: product.imageUrl ?? null,
    url: product.url,
    step: "",
    slot: "",
    reason: "",
    expectedResults: "",
    cautions: [] as string[],
    sponsored: false,
  };
}

/**
 * What we can honestly offer to say about this product.
 *
 * Derived per product from the data actually held for it, not a fixed menu.
 * Cicabelle's catalogue has concern tags on 352 of 444 in-stock products and
 * actives on 161 — a chip offered on all of them would come up empty most of
 * the time, which is worse than not offering it, because the shopper has
 * already spent the tap.
 *
 * "Is it right for my skin" is always there and is the one that starts the
 * safety questions. Everything else is answerable without knowing anything
 * about anybody, which is the point: the shopper who wanted a fact gets the
 * fact.
 */
function suggestionsFor(product: ProductCatalogItem, copy: ReturnType<typeof agentCopy>) {
  const chips: { ask: "about" | "actives" | "suits"; label: string }[] = [];
  if (product.concernsJson.length) chips.push({ ask: "about", label: copy.chip.about });
  if (product.activeIngredientsJson.length) chips.push({ ask: "actives", label: copy.chip.actives });
  chips.push({ ask: "suits", label: copy.chip.suits });
  return chips;
}

/** Our own tags, read out as a phrase. Never the merchant's marketing copy. */
function readableList(values: string[], lang: AgentLang) {
  const cleaned = values.map((value) => value.trim().toLowerCase()).filter(Boolean).slice(0, 4);
  if (cleaned.length <= 1) return cleaned[0] ?? "";
  const joiner = lang === "ar" ? " و" : " and ";
  return cleaned.slice(0, -1).join(lang === "ar" ? "، " : ", ") + joiner + cleaned[cleaned.length - 1];
}

function routineItemToProduct(item: {
  product: ProductCatalogItem;
  step: string;
  slot: string;
  reason: string;
  expectedResults: string;
  cautions: string[];
  sponsored: boolean;
}) {
  return {
    id: item.product.id,
    name: item.product.name,
    brand: item.product.brand,
    category: item.product.category,
    price: item.product.price,
    currency: item.product.currency,
    imageUrl: item.product.imageUrl ?? null,
    url: item.product.url,
    step: item.step,
    slot: item.slot,
    reason: normaliseAdvisorText(item.reason),
    expectedResults: item.expectedResults,
    cautions: item.cautions,
    sponsored: item.sponsored,
  };
}

const HAIR_ROUTINE: { step: RoutineStep; label: string }[] = [
  { step: "shampoo", label: "shampoo" },
  { step: "conditioner", label: "conditioner" },
  { step: "scalp", label: "scalp care" },
  { step: "oil", label: "hair oil" },
  { step: "mask", label: "weekly mask" },
];

function slotLabelFor(step: RoutineStep): string {
  return HAIR_ROUTINE.find((entry) => entry.step === step)?.label ?? BODY_LABELS[step] ?? step;
}

/**
 * Products the shopper asked for BY NAME, held in the routine across rebuilds.
 *
 * "Do you have any hair serum?" swapped the serum in; without this, the very
 * next "make it stronger" would rebuild the routine and silently drop the one
 * product the shopper specifically requested. A pin replaces the item on its
 * step or joins the end, still subject to the same hard safety filters as
 * everything else — a pinned product an allergy excludes stays out.
 */
/** The client card for a product the shopper asked for by name. */
function pinnedItem(product: ProductCatalogItem): ReturnType<typeof routineItemToProduct> {
  const step = routineStep(product);
  return {
    id: product.id,
    name: product.name,
    brand: product.brand,
    category: product.category,
    price: product.price,
    currency: product.currency,
    imageUrl: product.imageUrl ?? null,
    url: product.url,
    step,
    slot: slotLabelFor(step),
    reason: "In because you asked for it by name.",
    expectedResults: "Give it the same few weeks of regular use you'd give anything new.",
    cautions: ["Patch test before first use.", "Follow the label directions."],
    sponsored: false,
  };
}

function applyPins(
  items: ReturnType<typeof routineItemToProduct>[],
  pinnedIds: string[] | undefined,
  catalogue: ProductCatalogItem[],
  profile: IntakeProfileInput,
  tenantId: string,
  safety: SafetyTriage,
): ReturnType<typeof routineItemToProduct>[] {
  if (!pinnedIds?.length) return items;
  const result = [...items];
  for (const id of pinnedIds) {
    if (result.some((item) => item.id === id)) continue;
    const product = catalogue.find((row) => row.id === id);
    if (!product || !passesHardFilters(product, profile, tenantId, safety)) continue;
    const pinned = pinnedItem(product);
    const index = result.findIndex((item) => item.step === pinned.step);
    if (index >= 0) result[index] = pinned;
    else result.push(pinned);
  }
  return result;
}

/**
 * Hair and scalp matching. Runs the same hard safety filters as the routine
 * builder, so allergy/pregnancy exclusions still apply, then ranks by how well
 * the product's own concern tags match what the shopper said.
 */
function pickHairProducts(
  products: ProductCatalogItem[],
  concern: string,
  profile: IntakeProfileInput,
  tenantId: string,
  safety: SafetyTriage,
) {
  const text = concern.toLowerCase();
  const wants = [
    { term: "dandruff", match: /dandruff|flake|flaky/ },
    { term: "hair fall", match: /fall|loss|shed|thinn|bald/ },
    { term: "dry", match: /dry|frizz|damage|split/ },
    { term: "oily", match: /oily|greasy/ },
  ]
    .filter((entry) => entry.match.test(text))
    .map((entry) => entry.term);

  const ranked = products
    .filter((product) => passesHardFilters(product, profile, tenantId, safety))
    // Same hard gate as the face routine, in the other direction: a hair answer
    // is built from hair products, never from a face serum that happens to
    // mention shine.
    .filter((product) => productKind(product) === "hair")
    .map((product) => {
      const tags = product.concernsJson.map((tag) => tag.toLowerCase());
      const haystack = `${product.name} ${product.category} ${product.description}`.toLowerCase();
      const specific = wants.filter((want) => tags.includes(want) || haystack.includes(want)).length;
      return { product, score: specific * 10 + product.merchantPriority / 100 };
    })
    .sort((a, b) => b.score - a.score);

  // One product per routine, not one row per routine — the guard the face
  // builder has had for a while and this one never did. Two sizes of the same
  // shampoo are two catalogue rows and one product to a shopper, and both were
  // being offered as separate steps.
  const seenFamilies = new Set<string>();
  const distinct = ranked.filter(({ product }) => {
    const family = productFamily(product.name);
    if (!family) return true;
    if (seenFamilies.has(family)) return false;
    seenFamilies.add(family);
    return true;
  });

  // Best product per step, in routine order. Nothing is picked twice, so a
  // dandruff answer is a shampoo and the things you use alongside it.
  const chosen: typeof distinct = [];
  for (const entry of HAIR_ROUTINE) {
    const match = distinct.find(
      (candidate) =>
        routineStep(candidate.product) === entry.step &&
        !chosen.some((picked) => picked.product.id === candidate.product.id),
    );
    if (match) chosen.push(match);
  }

  return chosen.slice(0, 4).map(({ product }) => {
    const step = routineStep(product);
    const label = HAIR_ROUTINE.find((entry) => entry.step === step)?.label ?? "hair & scalp";
    return {
      id: product.id,
      name: product.name,
      brand: product.brand,
      category: product.category,
      price: product.price,
      currency: product.currency,
      imageUrl: product.imageUrl ?? null,
      url: product.url,
      step,
      slot: label,
      reason: wants.length
        ? `Chosen for the ${wants.slice(0, 2).join(" and ")} you described.`
        : `Your ${label} step for what you described.`,
      expectedResults:
        step === "shampoo"
          ? "Flaking and itch usually settle within two to four weeks of regular washes."
          : "Hair and scalp are slow. Most people give a new step six to eight weeks.",
      cautions: ["Patch test before first use.", "Follow the label directions."],
      sponsored: false,
    };
  });
}

const BODY_LABELS: Record<string, string> = {
  cleanser: "wash",
  moisturizer: "moisturiser",
  sunscreen: "sunscreen",
  exfoliant: "weekly exfoliant",
  treatment: "targeted step",
};

/**
 * Body, hand and foot matching.
 *
 * A dark-knuckles or rough-elbows question used to be answered with a facial
 * routine, because a face routine was the only thing the agent could build.
 * Body skin is thicker and tolerates different things, and the products made
 * for it are a different part of the catalogue — so this reads that part, under
 * the same hard safety filters as everything else.
 *
 * The reasons stay cosmetic. "Evens tone" is a claim about how skin looks;
 * "lightens" and "whitens" are claims this advisor does not make.
 */
function pickBodyProducts(
  products: ProductCatalogItem[],
  concern: string,
  profile: IntakeProfileInput,
  tenantId: string,
  safety: SafetyTriage,
) {
  const text = concern.toLowerCase();
  const wants = [
    { term: "dark spots", match: /dark|pigment|discolou?r|uneven|tone|melasma/ },
    { term: "dryness", match: /dry|crack|flak|peel|rough|scal/ },
    { term: "texture", match: /texture|bump|smooth|thick|callus|ingrown/ },
    { term: "redness", match: /red|irritat|itch|rash|sensitiv|chaf/ },
  ]
    .filter((entry) => entry.match.test(text))
    .map((entry) => entry.term);

  return products
    .filter((product) => passesHardFilters(product, profile, tenantId, safety))
    .filter((product) => productKind(product) === "body")
    .map((product) => {
      const tags = [...product.concernsJson, ...derivedConcerns(product)].map((tag) => tag.toLowerCase());
      const haystack = `${product.name} ${product.category} ${product.description}`.toLowerCase();
      const specific = wants.filter((want) => tags.includes(want) || haystack.includes(want)).length;
      return { product, score: specific * 10 + product.merchantPriority / 100 };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ product }) => {
      const step = routineStep(product);
      return {
        id: product.id,
        name: product.name,
        brand: product.brand,
        category: product.category,
        price: product.price,
        currency: product.currency,
        imageUrl: product.imageUrl ?? null,
        url: product.url,
        step,
        slot: BODY_LABELS[step] ?? "body care",
        reason: wants.length
          ? `Chosen for the ${wants.slice(0, 2).join(" and ")} you described.`
          : "A gentle body step for what you described.",
        expectedResults:
          "Body skin is slower than facial skin. Most people give this six to eight weeks of daily use before judging it.",
        cautions: [
          "Patch test on a small area before first use.",
          "Stop use if severe irritation occurs.",
          "Follow the label directions.",
        ],
        sponsored: false,
      };
    });
}

function shorten(text: string, max = 90) {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}
