import type { Metadata } from "next";
import { ExternalLink, HeartHandshake } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { ContributorCard } from "@/components/contributors/ContributorCard";
import { SITE } from "@/lib/site";
import { getGitHubContributors, getGitHubRepoInfo } from "@/lib/github";
import { buildMetadata } from "@/lib/metadata";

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

  return (
    <div className="min-h-screen bg-[#14161A] text-[#F5F5F5]">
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

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {contribData.contributors.map((c) => (
              <ContributorCard key={c.login} contributor={c} />
            ))}
          </div>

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
