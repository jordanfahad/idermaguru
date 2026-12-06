"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { consultationReturn, prepareConsultationReturn } from "@/lib/consultation-navigation";

export function PrivacyBackLink({ href, children }: { href: string; children: React.ReactNode }) {
  const [destination, setDestination] = useState(href);
  useEffect(() => { setDestination(consultationReturn(href)?.href ?? href); }, [href]);
  return <Link className="share-link" href={destination} onClick={() => prepareConsultationReturn(href)}>{children}</Link>;
}
