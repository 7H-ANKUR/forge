import type { Metadata } from "next";
import { ExternalLink, ShieldAlert, Lock, Scale } from "lucide-react";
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
  title: "Privacy, Security & License",
  description:
    "FORGE local-first privacy posture, experimental preview safety boundaries, MIT license, and third-party notices.",
  path: "/privacy",
});

export default async function PrivacyPage() {
  const repo = await getGitHubRepoInfo();

  const breadcrumb = buildBreadcrumbStructuredData([
    { name: "Home", path: "/" },
    { name: "Privacy, Security & License", path: "/privacy" },
  ]);

  return (
    <div className="min-h-screen bg-[#14161A] text-[#F5F5F5]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      <SiteHeader />

      <main className="relative forge-ambient-top">
        <div className="mx-auto max-w-4xl px-4 pb-24 pt-28 sm:px-6 sm:pt-32 lg:px-8">
          <p className="font-mono text-xs font-medium uppercase tracking-[0.16em] text-[#FF8A33]">
            Governance &amp; Safety
          </p>
          <h1 className="mt-3 text-4xl font-bold tracking-tight text-[#F5F5F5] sm:text-5xl">
            Privacy, Security &amp; License
          </h1>
          <p className="mt-4 text-base leading-relaxed text-[#969DA8]">
            Plain-language summary of how FORGE handles local data, credentials, preview security limits, and open-source licensing.
          </p>

          <div className="mt-12 space-y-8">
            <section className="rounded-2xl border border-[#303640] bg-[#191C21] p-6 sm:p-8">
              <div className="flex items-center gap-2.5">
                <Lock className="h-5 w-5 text-[#FF8A33]" />
                <h2 className="text-xl font-semibold text-[#F5F5F5]">
                  Local-first data &amp; credentials
                </h2>
              </div>
              <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#969DA8]">
                <li>
                  • FORGE requires no mandatory cloud sign-in or hosted account.
                </li>
                <li>
                  • Sessions, Skills Vault, Code Graph (<code className="font-mono text-[#F5F5F5]">memory.sqlite</code>), and Project Memory are stored locally inside <code className="font-mono text-[#F5F5F5]">$DSH_HOME</code>.
                </li>
                <li>
                  • API keys are stored via OS-backed credential storage (Windows Credential Manager / Linux Secret Service) and referenced via <code className="font-mono text-[#F5F5F5]">${"{credential:REF}"}</code> templates in MCP configurations.
                </li>
                <li>
                  • This marketing website uses no ad trackers, no client-side API credentials, and queries only public GitHub API metadata for releases and contributors.
                </li>
              </ul>
            </section>

            <section className="rounded-2xl border border-[#F59E0B]/35 bg-[#191C21] p-6 sm:p-8">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="h-5 w-5 text-[#F59E0B]" />
                <h2 className="text-xl font-semibold text-[#F5F5F5]">
                  Security &amp; experimental preview limitations
                </h2>
              </div>
              <p className="mt-4 text-sm leading-relaxed text-[#969DA8]">
                FORGE is active preview developer software. It has not undergone a formal third-party security audit and must not be treated as hardened for untrusted multi-tenant production workloads.
              </p>
              <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#969DA8]">
                <li>
                  • Sandboxing, approval prompts, and permission presets reduce risk, but do not guarantee absolute isolation.
                </li>
                <li>
                  • Run untrusted repositories or scripts inside a disposable VM, container, or isolated working directory.
                </li>
                <li>
                  • Review third-party plugins, skills, MCP servers, and proposed shell commands before approving execution.
                </li>
                <li>
                  • Windows desktop installers are currently unsigned — always verify downloads against <code className="font-mono text-[#F5F5F5]">SHA256SUMS.txt</code>.
                </li>
              </ul>
              <div className="mt-5 flex flex-wrap gap-4 text-xs font-medium">
                <a
                  href={SITE.safetyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#FF8A33] hover:text-[#FF6A1A]"
                >
                  Read SAFETY.md <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href={`${SITE.docsBaseUrl}/forge-phase8-threat-model.md`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#FF8A33] hover:text-[#FF6A1A]"
                >
                  Phase 8 Threat Model <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </section>

            <section className="rounded-2xl border border-[#303640] bg-[#191C21] p-6 sm:p-8">
              <div className="flex items-center gap-2.5">
                <Scale className="h-5 w-5 text-[#FF8A33]" />
                <h2 className="text-xl font-semibold text-[#F5F5F5]">
                  Open-source license &amp; third-party notices
                </h2>
              </div>
              <p className="mt-4 text-sm leading-relaxed text-[#969DA8]">
                FORGE is released under the <strong className="text-[#F5F5F5]">MIT License</strong> without warranty or liability. Upstream copyright and attribution notices for{" "}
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
                are preserved in the repository.
              </p>
              <div className="mt-5 flex flex-wrap gap-4 text-xs font-medium">
                <a
                  href={SITE.licenseUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#FF8A33] hover:text-[#FF6A1A]"
                >
                  LICENSE <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href={SITE.thirdPartyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#FF8A33] hover:text-[#FF6A1A]"
                >
                  THIRD_PARTY_NOTICES.md <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </section>
          </div>
        </div>
      </main>

      <SiteFooter hasDiscussions={repo.hasDiscussions} />
    </div>
  );
}
