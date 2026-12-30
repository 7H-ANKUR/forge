import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, BookOpen, Download } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { buildMetadata } from "@/lib/metadata";

export const metadata: Metadata = buildMetadata({
  title: "Page Not Found",
  description: "The requested FORGE page could not be found.",
  path: "/404",
  noIndex: true,
});

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[#0E0F12] text-[#F5F5F5]">
      <SiteHeader />
      <main className="mx-auto flex min-h-[70vh] max-w-3xl flex-col items-center justify-center px-5 pb-20 pt-28 text-center">
        <p className="font-mono text-xs uppercase tracking-[0.22em] text-[#FF8A33]">
          404 · Not Found
        </p>
        <h1 className="mt-4 text-4xl font-bold tracking-tight text-[#F5F5F5] sm:text-5xl">
          This page does not exist.
        </h1>
        <p className="mt-4 max-w-md text-sm leading-relaxed text-[#8E96A3]">
          The URL may have moved or been mistyped. Use the links below to return
          to the FORGE workspace overview, downloads, or documentation.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="forge-orange-btn inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Home</span>
          </Link>
          <Link
            href="/downloads"
            className="inline-flex items-center gap-2 rounded-full border border-[#303640] bg-[#191C21] px-5 py-2.5 text-sm font-medium text-[#F5F5F5] hover:border-[#FF6A1A]/60"
          >
            <Download className="h-4 w-4 text-[#FF8A33]" />
            <span>Downloads</span>
          </Link>
          <Link
            href="/docs"
            className="inline-flex items-center gap-2 rounded-full border border-[#303640] bg-[#191C21] px-5 py-2.5 text-sm font-medium text-[#F5F5F5] hover:border-[#FF6A1A]/60"
          >
            <BookOpen className="h-4 w-4 text-[#FF8A33]" />
            <span>Docs</span>
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
