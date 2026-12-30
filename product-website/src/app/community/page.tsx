import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink, Bug, GitPullRequest, Puzzle, FileText } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SITE } from "@/lib/site";
import { getGitHubRepoInfo } from "@/lib/github";
import {
  buildBreadcrumbStructuredData,
  buildMetadata,
  serializeJsonLd,
} from "@/lib/metadata";

export const metadata: Metadata = buildMetadata({
  title: "Community & Contributing",
  description:
    "How to report bugs, open pull requests, author SKILL.md agent skills or Cordis plugins, and contribute to FORGE.",
  path: "/community",
});

export default async function CommunityPage() {
  const repo = await getGitHubRepoInfo();

  const breadcrumb = buildBreadcrumbStructuredData([
    { name: "Home", path: "/" },
    { name: "Community & Contributing", path: "/community" },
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
              Community
            </p>
            <h1 className="mt-3 text-4xl font-bold tracking-tight text-[#F5F5F5] sm:text-5xl">
              Contribute to FORGE.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#969DA8]">
              Whether you are improving Windows/Linux packaging, extending the Rust skills engine, authoring reusable{" "}
              <code className="font-mono text-[#F5F5F5]">SKILL.md</code> workflows, or sharpening documentation, pull requests are welcome under the MIT license.
            </p>
          </div>

          <div className="mt-12 grid gap-5 md:grid-cols-2">
            <a
              href={SITE.issuesUrl}
              target="_blank"
              rel="noreferrer"
              className="group rounded-xl border border-[#303640] bg-[#191C21] p-6 transition-colors hover:border-[#FF6A1A]/50"
            >
              <Bug className="h-5 w-5 text-[#FF8A33]" />
              <h2 className="mt-4 text-lg font-semibold text-[#F5F5F5]">
                GitHub Issues
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#969DA8]">
                Report bugs with reproduction steps, OS/version info, and expected behavior, or propose focused improvements. Currently {repo.openIssues} open issues.
              </p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-[#FF8A33]">
                Open Issues <ExternalLink className="h-3 w-3" />
              </span>
            </a>

            <a
              href={SITE.contributingUrl}
              target="_blank"
              rel="noreferrer"
              className="group rounded-xl border border-[#303640] bg-[#191C21] p-6 transition-colors hover:border-[#FF6A1A]/50"
            >
              <GitPullRequest className="h-5 w-5 text-[#FF8A33]" />
              <h2 className="mt-4 text-lg font-semibold text-[#F5F5F5]">
                Pull Requests
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#969DA8]">
                Fork the repo, branch off <code className="font-mono text-[#F5F5F5]">main</code>, run <code className="font-mono text-[#F5F5F5]">pnpm run typecheck</code> and <code className="font-mono text-[#F5F5F5]">pnpm run constraints</code>, and keep desktop/CLI runtime parity intact.
              </p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-[#FF8A33]">
                Read CONTRIBUTING.md <ExternalLink className="h-3 w-3" />
              </span>
            </a>

            <a
              href={`${SITE.docsBaseUrl}/forge-skills-engine.md`}
              target="_blank"
              rel="noreferrer"
              className="group rounded-xl border border-[#303640] bg-[#191C21] p-6 transition-colors hover:border-[#FF6A1A]/50"
            >
              <Puzzle className="h-5 w-5 text-[#FF8A33]" />
              <h2 className="mt-4 text-lg font-semibold text-[#F5F5F5]">
                Skills &amp; Cordis Plugins
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#969DA8]">
                Create validated <code className="font-mono text-[#F5F5F5]">SKILL.md</code> agent skills or Cordis plugins and tag community repositories with <code className="font-mono text-[#F5F5F5]">forge-plugin</code>.
              </p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-[#FF8A33]">
                Skills Engine guide <ExternalLink className="h-3 w-3" />
              </span>
            </a>

            <Link
              href="/docs"
              className="group rounded-xl border border-[#303640] bg-[#191C21] p-6 transition-colors hover:border-[#FF6A1A]/50"
            >
              <FileText className="h-5 w-5 text-[#FF8A33]" />
              <h2 className="mt-4 text-lg font-semibold text-[#F5F5F5]">
                Documentation &amp; Guides
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#969DA8]">
                Help expand tutorials, local provider guides (Ollama, LM Studio, vLLM, llama.cpp), and troubleshooting notes for Windows and Linux.
              </p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-[#FF8A33]">
                Browse Docs →
              </span>
            </Link>
          </div>

          {/* Honest status of Discussions */}
          <div className="mt-10 rounded-xl border border-[#303640] bg-[#191C21] p-6 text-sm text-[#969DA8]">
            {repo.hasDiscussions ? (
              <p>
                GitHub Discussions is enabled on{" "}
                <a
                  href={`${SITE.repoUrl}/discussions`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#FF8A33] underline underline-offset-4"
                >
                  7H-ANKUR/forge/discussions
                </a>
                .
              </p>
            ) : (
              <p>
                <strong className="text-[#F5F5F5]">GitHub Discussions status:</strong>{" "}
                Not currently enabled on <code className="font-mono text-[#F5F5F5]">7H-ANKUR/forge</code>. Use{" "}
                <a
                  href={SITE.issuesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#FF8A33] underline underline-offset-4"
                >
                  GitHub Issues
                </a>{" "}
                for questions, bug reports, and feature proposals.
              </p>
            )}
          </div>
        </div>
      </main>

      <SiteFooter hasDiscussions={repo.hasDiscussions} />
    </div>
  );
}
