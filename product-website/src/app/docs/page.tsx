import type { Metadata } from "next";
import Image from "next/image";
import { ExternalLink, BookOpen, Terminal } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { CLI_COMMANDS, DOCS_SECTIONS, SITE } from "@/lib/site";
import { getGitHubRepoInfo } from "@/lib/github";
import {
  buildBreadcrumbStructuredData,
  buildMetadata,
  serializeJsonLd,
} from "@/lib/metadata";

export const metadata: Metadata = buildMetadata({
  title: "Documentation",
  description:
    "FORGE documentation entry point: quickstart guides, CLI distribution, Skills Engine, Code Graph architecture, security threat model, and evaluation reports.",
  path: "/docs",
});

export default async function DocsPage() {
  const repo = await getGitHubRepoInfo();

  const breadcrumb = buildBreadcrumbStructuredData([
    { name: "Home", path: "/" },
    { name: "Documentation", path: "/docs" },
  ]);

  return (
    <div className="min-h-screen bg-[#14161A] text-[#F5F5F5]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      <SiteHeader />

      <main className="relative forge-ambient-top">
        <div className="mx-auto max-w-6xl px-4 pb-24 pt-28 sm:px-6 sm:pt-32 lg:px-8">
          <div className="max-w-3xl">
            <p className="font-mono text-xs font-medium uppercase tracking-[0.16em] text-[#FF8A33]">
              Documentation
            </p>
            <h1 className="mt-3 text-4xl font-bold tracking-tight text-[#F5F5F5] sm:text-5xl">
              Learn how FORGE works.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#969DA8]">
              Technical documentation, subsystem guides, threat models, and reproducible benchmark reports live directly inside the{" "}
              <a
                href={SITE.repoUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[#F5F5F5] underline decoration-[#303640] underline-offset-4 hover:text-[#FF8A33]"
              >
                7H-ANKUR/forge
              </a>{" "}
              repository.
            </p>
          </div>

          {/* Categorized Docs Grid */}
          <div className="mt-12 grid gap-8 md:grid-cols-2">
            {DOCS_SECTIONS.map((section) => (
              <div
                key={section.category}
                className="rounded-2xl border border-[#303640] bg-[#191C21] p-6"
              >
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[#FF8A33]" />
                  <h2 className="text-lg font-semibold text-[#F5F5F5]">
                    {section.category}
                  </h2>
                </div>
                <div className="mt-4 divide-y divide-[#303640]/70">
                  {section.items.map((item) => (
                    <a
                      key={item.href}
                      href={item.href}
                      target="_blank"
                      rel="noreferrer"
                      className="group block py-3.5 first:pt-1 last:pb-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#F5F5F5] group-hover:text-[#FF8A33]">
                          {item.title}
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#666E79] group-hover:text-[#FF8A33]" />
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#969DA8]">
                        {item.description}
                      </p>
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* CLI Quick Reference */}
          <section id="cli-commands" className="mt-16">
            <div className="flex items-center gap-2.5">
              <Terminal className="h-5 w-5 text-[#FF8A33]" />
              <h2 className="text-2xl font-semibold tracking-tight text-[#F5F5F5]">
                CLI command reference
              </h2>
            </div>
            <p className="mt-2 text-sm text-[#969DA8]">
              Existing <code className="font-mono text-[#F5F5F5]">dsh</code> commands remain supported as backward-compatible aliases.
            </p>

            <div className="mt-6 overflow-x-auto rounded-xl border border-[#303640] bg-[#191C21]">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead className="border-b border-[#303640] bg-[#14161A] text-[#666E79]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">Command</th>
                    <th className="px-4 py-3 font-medium">Purpose</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#303640]/60">
                  {CLI_COMMANDS.map((row) => (
                    <tr key={row.cmd}>
                      <td className="px-4 py-3 text-[#969DA8] whitespace-nowrap">
                        {row.group}
                      </td>
                      <td className="px-4 py-3 font-mono text-[#F5F5F5]">
                        {row.cmd}
                      </td>
                      <td className="px-4 py-3 text-[#969DA8]">
                        {row.purpose}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Official Brand Mark */}
          <section className="mt-16 rounded-2xl border border-[#303640] bg-[#191C21] p-6 sm:p-8">
            <div className="flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
              <div className="max-w-lg">
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#FF8A33]">
                  Official Brand Assets
                </p>
                <h2 className="mt-2 text-xl font-semibold text-[#F5F5F5]">
                  FORGE visual identity
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#969DA8]">
                  Use the official SVG marks directly without stretching, recoloring, or adding synthetic glows. See{" "}
                  <a
                    href={`${SITE.repoUrl}/blob/main/BRAND_GUIDELINES.md`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#FF8A33] underline underline-offset-4"
                  >
                    BRAND_GUIDELINES.md
                  </a>
                  .
                </p>
              </div>
              <div className="overflow-hidden rounded-xl border border-[#303640] bg-[#14161A] p-4">
                <Image
                  src="/branding/forge-logo-full.svg"
                  alt="Official FORGE full wordmark logo"
                  width={320}
                  height={80}
                  className="h-auto w-[280px] sm:w-[320px]"
                />
              </div>
            </div>
          </section>
        </div>
      </main>

      <SiteFooter hasDiscussions={repo.hasDiscussions} />
    </div>
  );
}
