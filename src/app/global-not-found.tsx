import type { Metadata } from "next";
import Link from "next/link";
import RootDocument from "./root-document";

export const metadata: Metadata = {
  title: "Page not found | AI Derma Guru",
  description: "The requested page could not be found.",
};

export default function GlobalNotFound() {
  return (
    <RootDocument>
      <main className="plain-page content-page">
        <p className="eyebrow">404</p>
        <h1>Page not found</h1>
        <p className="lead">We could not find that page.</p>
        <Link className="share-link" href="/">Back home</Link>
      </main>
    </RootDocument>
  );
}
