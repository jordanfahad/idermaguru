import RootDocument from "@/app/root-document";

export { metadata } from "@/app/root-document";

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return <RootDocument>{children}</RootDocument>;
}
