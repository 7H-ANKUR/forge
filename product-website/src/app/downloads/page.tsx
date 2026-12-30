import type { Metadata } from "next";
import { ExternalLink, ShieldAlert, Terminal } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { InstallPanel } from "@/components/downloads/InstallPanel";
import { CopyButton } from "@/components/ui/CopyButton";
import { SITE } from "@/lib/site";
import { getForgeReleases } from "@/lib/releases";
import { getGitHubRepoInfo } from "@/lib/github";
import {
  buildBreadcrumbStructuredData,
  buildMetadata,
  serializeJsonLd,
} from "@/lib/metadata";

export const metadata: Metadata = buildMetadata({
  title: "Downloads",
  description:
    "Download FORGE Desktop installers for Windows (x64) and Linux (x86_64), verify SHA-256 checksums, or install the standalone FORGE CLI.",
  path: "/downloads",
});

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export default async function DownloadsPage() {
  const [releases, repo] = await Promise.all([
    getForgeReleases(),
    getGitHubRepoInfo(),
  ]);

  const breadcrumb = buildBreadcrumbStructuredData([
    { name: "Home", path: "/" },
    { name: "Downloads", path: "/downloads" },
  ]);

  return (
    <div className="min-h-screen bg-[#14161A] text-[#F5F5F5]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumb) }}
      />
      <SiteHeader />

      <main className="relative overflow-hidden forge-ambient-top">
        <div className="mx-auto max-w-6xl px-4 pb-24 pt-28 sm:px-6 sm:pt-32 lg:px-8">
          <div className="max-w-3xl">
            <p className="font-mono text-xs font-medium uppercase tracking-[0.16em] text-[#FF8A33]">
              Official Downloads
            </p>
            <h1 className="mt-3 text-4xl font-bold tracking-tight text-[#F5F5F5] sm:text-5xl">
              Download FORGE
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#969DA8]">
              Artifacts are pulled from public GitHub Releases on{" "}
              <a
                href={SITE.releasesUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[#F5F5F5] underline decoration-[#303640] underline-offset-4 hover:text-[#FF8A33]"
              >
                7H-ANKUR/forge
              </a>
              . Always verify SHA-256 checksums before running unsigned preview installers.
            </p>
          </div>

          <div className="mt-10">
            <InstallPanel releases={releases} />
          </div>

          {/* Safer inspect-then-execute CLI instructions */}
          <section className="mt-14 grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-[#303640] bg-[#191C21] p-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5F5]">
                <Terminal className="h-4 w-4 text-[#FF8A33]" />
                <span>Windows — Inspect before executing</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#969DA8]">
                Download <code className="font-mono text-[#F5F5F5]">install.ps1</code>, review its source, then run per-user without altering global execution policy.
              </p>
              <div className="mt-4 overflow-x-auto rounded-lg border border-[#303640] bg-[#111215] p-3.5 font-mono text-[11px] leading-relaxed text-[#D2D6DC]">
                <pre className="whitespace-pre-wrap break-all">{`Invoke-WebRequest -Uri https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.ps1 -OutFile install.ps1
Get-Content install.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\\install.ps1`}</pre>
              </div>
              <div className="mt-3">
                <CopyButton
                  value={`Invoke-WebRequest -Uri https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.ps1 -OutFile install.ps1`}
                  label="Copy download command"
                />
              </div>
            </div>

            <div className="rounded-xl border border-[#303640] bg-[#191C21] p-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F5F5F5]">
                <Terminal className="h-4 w-4 text-[#FF8A33]" />
                <span>Linux — Inspect before executing</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[#969DA8]">
                Fetch <code className="font-mono text-[#F5F5F5]">install.sh</code>, inspect it locally, then run without <code className="font-mono text-[#F5F5F5]">sudo</code>. Supports Bash, Zsh, and Fish.
              </p>
              <div className="mt-4 overflow-x-auto rounded-lg border border-[#303640] bg-[#111215] p-3.5 font-mono text-[11px] leading-relaxed text-[#D2D6DC]">
                <pre className="whitespace-pre-wrap break-all">{`curl -fsSL https://raw.githubusercontent.com/7H-ANKUR/forge/main/scripts/install.sh -o install.sh
less install.sh
sh install.sh`}</pre>
              </div>
              <div className="mt-3">
                <CopyButton value={SITE.installLinuxWget} label="Copy wget fallback" />
              </div>
            </div>
          </section>

          {/* Release History */}
          <section className="mt-14">
            <h2 className="text-2xl font-semibold tracking-tight text-[#F5F5F5]">
              Published release history
            </h2>
            <p className="mt-2 text-sm text-[#969DA8]">
              Every artifact listed below links directly to its verified GitHub Release asset.
            </p>

            <div className="mt-6 space-y-4">
              {releases.allReleases.length === 0 ? (
                <div className="rounded-xl border border-[#303640] bg-[#191C21] p-6 text-sm text-[#969DA8]">
                  No published releases were found on GitHub yet.
                </div>
              ) : (
                releases.allReleases.map((rel) => (
                  <div
                    key={rel.tagName}
                    className="rounded-xl border border-[#303640] bg-[#191C21] p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#303640]/80 pb-3.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-base font-semibold text-[#F5F5F5]">
                          {rel.tagName}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] ${
                            rel.prerelease
                              ? "border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]"
                              : "border-[#22C55E]/40 bg-[#22C55E]/10 text-[#4ADE80]"
                          }`}
                        >
                          {rel.prerelease ? "Prerelease" : "Stable"}
                        </span>
                        <span className="text-xs text-[#666E79]">
                          {formatDate(rel.publishedAt)}
                        </span>
                      </div>
                      <a
                        href={rel.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#FF8A33] hover:text-[#FF6A1A]"
                      >
                        View on GitHub
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>

                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[540px] text-left text-xs">
                        <thead>
                          <tr className="text-[#666E79]">
                            <th className="py-2 pr-4 font-medium">Asset</th>
                            <th className="py-2 pr-4 font-medium">Arch</th>
                            <th className="py-2 pr-4 font-medium">Size</th>
                            <th className="py-2 pr-4 font-medium">Signature</th>
                            <th className="py-2 text-right font-medium">Download</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#303640]/50">
                          {rel.assets.map((asset) => (
                            <tr key={asset.name}>
                              <td className="py-2.5 pr-4 font-mono text-[#F5F5F5]">
                                {asset.name}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-[#969DA8]">
                                {asset.arch}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-[#969DA8] tabular-nums">
                                {asset.sizeLabel}
                              </td>
                              <td className="py-2.5 pr-4">
                                {asset.kind === "checksum" || asset.kind === "blockmap" ? (
                                  <span className="text-[#666E79]">Metadata</span>
                                ) : asset.signed ? (
                                  <span className="text-[#22C55E]">Signed</span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[#F59E0B]">
                                    <ShieldAlert className="h-3 w-3" />
                                    Unsigned
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 text-right">
                                <a
                                  href={asset.downloadUrl}
                                  className="font-medium text-[#FF8A33] hover:text-[#FF6A1A]"
                                >
                                  Download
                                </a>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </main>

      <SiteFooter hasDiscussions={repo.hasDiscussions} />
    </div>
  );
}
