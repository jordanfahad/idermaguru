import { notFound } from "next/navigation";
import RootDocument from "@/app/root-document";

export { metadata } from "@/app/root-document";
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ lang: "en" }, { lang: "ar" }];
}

// Route parameters keep the privacy variants static and the first HTML correct.
// Reading request headers in the shared document would make every page dynamic.
export default async function LocalizedLayout({ children, params }: {
  children: React.ReactNode;
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  if (lang !== "en" && lang !== "ar") notFound();
  return <RootDocument lang={lang}>{children}</RootDocument>;
}
