import type { Metadata } from "next";
import { ExternalLink, HeartHandshake } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { ContributorCard } from "@/components/contributors/ContributorCard";
import { SITE } from "@/lib/site";
import { getGitHubContributors, getGitHubRepoInfo } from "@/lib/github";
import {
  buildBreadcrumbStructuredData,
  buildMetadata,
  serializeJsonLd,
} from "@/lib/metadata";

export const metadata: Metadata = buildMetadata({
  title: "Contributors",
  description:
    "Recognising the verified contributors and maintainers building FORGE — an open-source, local-first AI developer harness.",
  path: "/contributors",
});

export default async function ContributorsPage() {
  const [contribData, repo] = await Promise.all([
    getGitHubContributors(),
    getGitHubRepoInfo(),
  ]);

  const owners = contribData.contributors.filter((c) => c.isOwner);
  const communityContributors = contribData.contributors.filter((c) => !c.isOwner);

  const breadcrumb = buildBreadcrumbStructuredData([
    { name: "Home", path: "/" },
    { name: "Contributors", path: "/contributors" },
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
              Built in India. Open to the world.
            </p>
            <h1 className="mt-3 text-4xl font-bold tracking-tight text-[#F5F5F5] sm:text-5xl">
              Contributors
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#969DA8]">
              FORGE recognises the real people contributing code, documentation, CLI tooling, and architecture reviews on{" "}
              <a
                href={SITE.repoUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[#F5F5F5] underline decoration-[#303640] underline-offset-4 hover:text-[#FF8A33]"
              >
                7H-ANKUR/forge
              </a>
              . Data is sourced from public GitHub contributor history{" "}
              <span className="font-mono text-xs text-[#666E79]">
                ({contribData.isLive ? "live API" : "verified fallback snapshot"})
              </span>
              .
            </p>
          </div>

          {/* Owners */}
          <section className="mt-12">
            <div className="mb-5 flex items-baseline justify-between border-b border-[#232730] pb-2.5">
              <h2 className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-[#FF8A33]">
                Owners
              </h2>
              <span className="font-mono text-[11px] text-[#666E79] tabular-nums">
                {owners.length}
              </span>
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {owners.map((owner) => (
                <ContributorCard key={owner.login} contributor={owner} />
              ))}
            </div>
          </section>

          {/* Contributors */}
          <section className="mt-12">
            <div className="mb-5 flex items-baseline justify-between border-b border-[#232730] pb-2.5">
              <h2 className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-[#969DA8]">
                Contributors
              </h2>
              <span className="font-mono text-[11px] text-[#666E79] tabular-nums">
                {communityContributors.length}
              </span>
            </div>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {communityContributors.map((c) => (
                <ContributorCard key={c.login} contributor={c} />
              ))}
              <a
                href={SITE.contributingUrl}
                target="_blank"
                rel="noreferrer"
                className="flex flex-col justify-between rounded-xl border border-dashed border-[#303640] bg-[#14161A]/60 p-5 transition-colors hover:border-[#FF6A1A]/60"
              >
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#FF8A33]">
                    Open Source · MIT
                  </p>
                  <h3 className="mt-2 text-base font-semibold text-[#F5F5F5]">
                    Join the contributor list
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-[#8E96A3]">
                    New contributors appear here automatically once their commits merge to{" "}
                    <code className="font-mono text-[#F5F5F5]">main</code>.
                  </p>
                </div>
                <div className="mt-5 flex items-center justify-between text-xs font-medium text-[#FF8A33]">
                  <span>CONTRIBUTING.md →</span>
                  <span className="font-mono text-[#666E79]">
                    {repo.openIssues} open issues
                  </span>
                </div>
              </a>
            </div>
          </section>

          {/* Attribution Correction & Upstream Notice */}
          <div className="mt-14 grid gap-6 md:grid-cols-2">
            <div className="rounded-xl border border-[#303640] bg-[#191C21] p-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5F5]">
                <HeartHandshake className="h-4 w-4 text-[#FF8A33]" />
                <span>Attribution preferences</span>
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-[#969DA8]">
                Want to update your preferred public display name, contribution area, or opt out of listing? Open a quick issue and we will update your attribution directly.
              </p>
              <a
                href={SITE.issuesUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#FF8A33] hover:text-[#FF6A1A]"
              >
                Request attribution update
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <div className="rounded-xl border border-[#303640] bg-[#191C21] p-6">
              <h2 className="text-sm font-semibold text-[#F5F5F5]">
                Upstream foundation
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#969DA8]">
                FORGE builds upon the MIT-licensed{" "}
                <a
                  href={SITE.upstreamUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#F5F5F5] underline decoration-[#303640] underline-offset-4 hover:text-[#FF8A33]"
                >
                  DeepSeek Harness
                </a>{" "}
                and{" "}
                <a
                  href={SITE.cordisUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#F5F5F5] underline decoration-[#303640] underline-offset-4 hover:text-[#FF8A33]"
                >
                  Cordis
                </a>{" "}
                plugin runtime. All upstream licenses, copyrights, and notices are preserved in{" "}
                <a
                  href={SITE.thirdPartyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#F5F5F5] underline decoration-[#303640] underline-offset-4 hover:text-[#FF8A33]"
                >
                  THIRD_PARTY_NOTICES.md
                </a>
                .
              </p>
            </div>
          </div>
        </div>
      </main>

      <SiteFooter hasDiscussions={repo.hasDiscussions} />
    </div>
  );
}
