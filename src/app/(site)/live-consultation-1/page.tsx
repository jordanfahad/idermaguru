import type { Metadata } from "next";
import { ConciergeConsultation } from "@/components/concierge-consultation";
import { headers } from "next/headers";
import { getLiveConsultationConfig } from "@/services/live-consultations";
import { resolveMarket } from "@/lib/cicabelle-market";
import { publicSnapshotsEnabled } from "@/lib/flags";

export const metadata: Metadata = {
  title: "Skin advice chat | AI Derma Guru",
  description:
    "Chat or talk with the AI skin advisor and get a simple skincare routine built from the store's own products.",
};

export const dynamic = "force-dynamic";

export default async function LiveConsultationOnePage({
  searchParams,
  params: routeParams,
}: {
  searchParams: Promise<{ src?: string; lang?: string; country?: string; q?: string }>;
  params: Promise<{ lang?: string }>;
}) {
  const params = await searchParams;
  const routeLang = (await routeParams).lang;
  const initialQuestion = typeof params.q === "string"
    ? params.q.replace(/\s+/g, " ").trim().slice(0, 300) || undefined
    : undefined;
  // The app's chosen country when it sends one, else where the visitor is (Vercel's
  // edge geolocation): a shopper in Saudi Arabia or Kuwait sees that store, not the UAE's.
  const market = resolveMarket(params.country, (await headers()).get("x-vercel-ip-country"));
  const config = await getLiveConsultationConfig("live-consultation-1");
  const curatedProducts = config.products.map((product) => ({
    ...product,
    trust: "Selected from an approved retail catalog after suitability checks.",
  }));
  // Known on the server so the app's first paint already has the right header and language.
  return (
    <ConciergeConsultation
      curatedProducts={curatedProducts}
      vendorShares={config.vendors}
      inApp={params.src === "cicabelle-app"}
      initialLang={(routeLang ?? params.lang) === "ar" ? "ar" : "en"}
      market={market}
      initialQuestion={initialQuestion}
      snapshotsEnabled={publicSnapshotsEnabled()}
    />
  );
}
