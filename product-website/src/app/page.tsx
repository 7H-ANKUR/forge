import Link from "next/link";
import { ArrowRight, ExternalLink, Download } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { EditorialHero } from "@/components/motion/EditorialHero";
import { ScrollWorkspaceStage } from "@/components/motion/ScrollWorkspaceStage";
import { ManifestoReveal } from "@/components/motion/ManifestoReveal";
import { StickyEngineGallery } from "@/components/motion/StickyEngineGallery";
import { KineticMarquee } from "@/components/motion/KineticMarquee";
import { CounterMetrics } from "@/components/motion/CounterMetrics";
import { DemoTabs } from "@/components/product/DemoTabs";
import { TerminalTuiPreview } from "@/components/product/TerminalTuiPreview";
import { InstallPanel } from "@/components/downloads/InstallPanel";
import { ContributorCard } from "@/components/contributors/ContributorCard";
import { LightboxImage } from "@/components/ui/LightboxImage";
import { CopyButton } from "@/components/ui/CopyButton";
import { SITE, BENCHMARK_SUITES, ROADMAP, FAQ_ITEMS } from "@/lib/site";
import { getForgeReleases } from "@/lib/releases";
import { getGitHubContributors, getGitHubRepoInfo } from "@/lib/github";
import {
  buildMetadata,
  buildSiteStructuredData,
  serializeJsonLd,
} from "@/lib/metadata";

export const metadata = buildMetadata({ path: "/" });

const ROADMAP_BADGE: Record<string, string> = {
  Implemented: "text-[#4ADE80]",
  "In development": "text-[#FF8A33]",
  Planned: "text-[#8E96A3]",
  "Future research": "text-[#555C68]",
};

export default async function HomePage() {
  const [releases, repo, contribData] = await Promise.all([
    getForgeReleases(),
    getGitHubRepoInfo(),
    getGitHubContributors(),
  ]);

  const latestVersion =
    releases.latestStable?.tagName ??
    releases.latestPrerelease?.tagName ??
    "v0.3.0";

  const structuredData = buildSiteStructuredData(
    latestVersion,
    contribData.contributors
  );

  const owners = contribData.contributors.filter((c) => c.isOwner);
  const communityContributors = contribData.contributors.filter((c) => !c.isOwner);

  return (
    <div className="min-h-screen bg-[#0E0F12] text-[#F5F5F5]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }}
      />

      <SiteHeader />

      <main>
        {/* Opening Monumental Editorial Hero */}
        <EditorialHero latestVersion={latestVersion} />

        {/* Sticky 3D Perspective Reveal of Real Desktop Workspace */}
        <ScrollWorkspaceStage />

        {/* Word-by-Word Scroll-Scrubbed Philosophy Manifesto */}
        <ManifestoReveal />

        {/* Kinetic Scroll-Velocity Typography Strip */}
        <KineticMarquee />

        {/* Sticky Split Gallery: Six Real Engines + 9-Module Workspace */}
        <StickyEngineGallery />

        {/* Desktop & CLI Split Showcase */}
        <section
          id="cli-desktop"
          className="border-t border-[#232730] bg-[#0E0F12] py-24 sm:py-32"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
            <div className="mb-14 flex flex-col justify-between gap-6 border-b border-[#232730] pb-10 lg:flex-row lg:items-end">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF8A33]">
                  03 / Surfaces
                </p>
                <h2 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-5xl">
                  One harness. Two ways to work.
                </h2>
              </div>
              <p className="max-w-md text-sm leading-relaxed text-[#8E96A3]">
                Configure providers, OS keyring credentials, skills, memory, and
                MCP servers once — Desktop, Web UI, and CLI share one{" "}
                <code className="font-mono text-[#F5F5F5]">$DSH_HOME</code> state.
              </p>
            </div>

            <div className="grid gap-12 lg:grid-cols-2 lg:gap-14">
              {/* Desktop */}
              <div className="flex flex-col">
                <div className="mb-4 flex items-baseline justify-between border-b border-[#232730] pb-3">
                  <h3 className="text-xl font-medium text-[#F5F5F5]">
                    FORGE Desktop
                  </h3>
                  <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#666E79]">
                    Windows · Linux
                  </span>
                </div>
                <p className="mb-6 text-sm leading-relaxed text-[#8E96A3]">
                  Integrated chat, Workspace | Code Graph | Diffs switcher, Model
                  &amp; MCP Hubs, Project Memory, and startup recovery.
                </p>
                <LightboxImage
                  src="/screenshots/desktop-workspace.png"
                  alt="FORGE Desktop application workspace"
                  width={1280}
                  height={1024}
                />
                <div className="mt-5">
                  <Link
                    href="/downloads"
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-[#FF8A33] hover:text-[#FF6A1A]"
                  >
                    Explore Desktop downloads <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>

              {/* CLI */}
              <div className="flex flex-col">
                <div className="mb-4 flex items-baseline justify-between border-b border-[#232730] pb-3">
                  <h3 className="text-xl font-medium text-[#F5F5F5]">
                    FORGE CLI
                  </h3>
                  <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#666E79]">
                    TUI · Headless
                  </span>
                </div>
                <p className="mb-6 text-sm leading-relaxed text-[#8E96A3]">
                  Full-screen interactive TUI with live slash commands, Plan Mode,{" "}
                  <code className="font-mono text-[#F5F5F5]">/swarm</code>{" "}
                  monitor, and a zero-dependency native Rust launcher.
                </p>
                <TerminalTuiPreview compact />
                <div className="mt-5 space-y-2">
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#262B34] bg-[#14161A] px-3 py-2">
                    <code className="truncate font-mono text-[11px] text-[#969DA8]">
                      <span className="mr-2 text-[#555C68]">PS</span>
                      {SITE.installWindows}
                    </code>
                    <CopyButton value={SITE.installWindows} label="Copy" />
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#262B34] bg-[#14161A] px-3 py-2">
                    <code className="truncate font-mono text-[11px] text-[#969DA8]">
                      <span className="mr-2 text-[#555C68]">SH</span>
                      {SITE.installLinux}
                    </code>
                    <CopyButton value={SITE.installLinux} label="Copy" />
                  </div>
                </div>
                <div className="mt-5">
                  <Link
                    href="/docs#cli-commands"
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-[#FF8A33] hover:text-[#FF6A1A]"
                  >
                    CLI command reference <ArrowRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Interactive Product Demonstration Tabs */}
        <section
          id="demos"
          className="border-t border-[#232730] bg-[#14161A] py-24 sm:py-32"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
            <div className="mb-10 max-w-2xl">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF8A33]">
                04 / Interactive Walkthrough
              </p>
              <h2 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-5xl">
                Every surface, live.
              </h2>
            </div>
            <DemoTabs />
          </div>
        </section>

        {/* Installation Panel */}
        <section
          id="install"
          className="border-t border-[#232730] bg-[#0E0F12] py-24 sm:py-32"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
            <div className="mb-12 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF8A33]">
                  05 / Install
                </p>
                <h2 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-5xl">
                  Get started with FORGE.
                </h2>
              </div>
              <Link
                href="/downloads"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#FF8A33] hover:text-[#FF6A1A]"
              >
                All releases &amp; checksums <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <InstallPanel releases={releases} compact />
          </div>
        </section>

        {/* Benchmarks & Rust Roadmap */}
        <section
          id="benchmarks"
          className="border-t border-[#232730] bg-[#14161A] py-24 sm:py-32"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
            <div className="mb-12 max-w-3xl">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF8A33]">
                06 / Measured Evaluation
              </p>
              <h2 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-5xl">
                Building towards a Rust-native future.
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-[#8E96A3] sm:text-[15px]">
                Every figure below is measured from reproducible scripts inside the
                repository. Current native Rust components:{" "}
                <code className="font-mono text-[#F5F5F5]">forge-skills-engine</code>{" "}
                and <code className="font-mono text-[#F5F5F5]">forge-cli-launcher</code>.
              </p>
            </div>

            {/* Count-up headline metrics */}
            <CounterMetrics />

            {/* Detailed suite report links */}
            <div className="mt-12 grid gap-8 md:grid-cols-3">
              {BENCHMARK_SUITES.map((suite) => (
                <div key={suite.id} className="flex flex-col border-t border-[#2A2F38] pt-5">
                  <h3 className="text-[15px] font-semibold text-[#F5F5F5]">
                    {suite.title}
                  </h3>
                  <p className="mt-1 text-xs text-[#8E96A3]">{suite.subtitle}</p>
                  <p className="mt-3 text-[11px] leading-relaxed text-[#5F6774]">
                    {suite.environment}
                  </p>
                  <a
                    href={suite.sourceDoc}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-auto inline-flex items-center gap-1 pt-4 font-mono text-[11px] text-[#FF8A33] hover:text-[#FF6A1A]"
                  >
                    Methodology report <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ))}
            </div>

            {/* Minimal hairline Roadmap */}
            <div className="mt-20 border-t border-[#262B34] pt-10">
              <p className="mb-6 font-mono text-[11px] uppercase tracking-[0.18em] text-[#8E96A3]">
                Roadmap — What ships today vs. planned
              </p>
              <div className="divide-y divide-[#232730]">
                {ROADMAP.map((item) => (
                  <div
                    key={item.phase}
                    className="grid gap-2 py-5 md:grid-cols-12 md:items-baseline"
                  >
                    <span className="font-mono text-xs text-[#8E96A3] md:col-span-2">
                      {item.phase}
                    </span>
                    <div className="md:col-span-8">
                      <h4 className="text-[15px] font-medium text-[#F5F5F5]">
                        {item.title}
                      </h4>
                      <p className="mt-1 text-xs leading-relaxed text-[#7F8794]">
                        {item.summary}
                      </p>
                    </div>
                    <span
                      className={`font-mono text-[11px] uppercase tracking-[0.1em] md:col-span-2 md:text-right ${
                        ROADMAP_BADGE[item.status] ?? "text-[#8E96A3]"
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Community & Contributors */}
        <section
          id="community"
          className="border-t border-[#232730] bg-[#0E0F12] py-24 sm:py-32"
        >
          <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
            <div className="flex flex-col justify-between gap-6 border-b border-[#232730] pb-10 lg:flex-row lg:items-end">
              <div className="max-w-2xl">
                <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF8A33]">
                  07 / Built in India. Open to the world.
                </p>
                <h2 className="mt-3 text-4xl font-semibold tracking-[-0.03em] text-[#F5F5F5] sm:text-5xl">
                  Built together. Open to everyone.
                </h2>
                <p className="mt-4 text-sm leading-relaxed text-[#8E96A3] sm:text-[15px]">
                  Developed openly under the MIT License and positioned as
                  India&apos;s first open-source, local-first, model-independent
                  AI developer harness — welcoming contributors globally.
                </p>
              </div>
              <a
                href={SITE.contributingUrl}
                target="_blank"
                rel="noreferrer"
                className="forge-orange-btn inline-flex shrink-0 items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold"
              >
                Contribute to FORGE <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            {/* Owners */}
            <div className="mt-12">
              <div className="mb-5 flex items-baseline justify-between border-b border-[#232730] pb-2.5">
                <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-[#FF8A33]">
                  Owners
                </h3>
                <span className="font-mono text-[11px] text-[#666E79] tabular-nums">
                  {owners.length}
                </span>
              </div>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {owners.map((owner) => (
                  <ContributorCard key={owner.login} contributor={owner} />
                ))}
              </div>
            </div>

            {/* Contributors */}
            <div className="mt-12">
              <div className="mb-5 flex items-baseline justify-between border-b border-[#232730] pb-2.5">
                <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.18em] text-[#969DA8]">
                  Contributors
                </h3>
                <span className="font-mono text-[11px] text-[#666E79] tabular-nums">
                  {communityContributors.length}
                </span>
              </div>
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {communityContributors.map((contributor) => (
                  <ContributorCard
                    key={contributor.login}
                    contributor={contributor}
                  />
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
                    <h4 className="mt-2 text-base font-semibold text-[#F5F5F5]">
                      Join the contributor list
                    </h4>
                    <p className="mt-2 text-xs leading-relaxed text-[#8E96A3]">
                      Rust runtime work, SKILL.md workflows, Cordis plugins, Linux
                      packaging, or docs — PRs are welcome.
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
            </div>
          </div>
        </section>

        {/* Minimal FAQ (synced with FAQPage JSON-LD) */}
        <section
          id="faq"
          className="border-t border-[#232730] bg-[#14161A] py-24 sm:py-28"
        >
          <div className="mx-auto max-w-4xl px-5 sm:px-8 lg:px-12">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#FF8A33]">
              08 / Questions
            </p>
            <h2 className="mt-3 text-3xl font-semibold tracking-[-0.025em] text-[#F5F5F5] sm:text-4xl">
              About FORGE
            </h2>

            <div className="mt-10 divide-y divide-[#262B34] border-y border-[#262B34]">
              {FAQ_ITEMS.map((item) => (
                <details key={item.question} className="group py-6">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-[16px] font-medium text-[#F5F5F5] [&::-webkit-details-marker]:hidden">
                    <span>{item.question}</span>
                    <span
                      aria-hidden="true"
                      className="shrink-0 font-mono text-xl leading-none text-[#FF8A33] transition-transform duration-200 group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[#8E96A3]">
                    {item.answer}
                  </p>
                </details>
              ))}
            </div>

            <div className="mt-16 flex flex-wrap items-center justify-between gap-6">
              <p className="text-xl font-medium tracking-tight text-[#F5F5F5]">
                Your infrastructure. Your models. Your rules.
              </p>
              <Link
                href="/downloads"
                className="forge-orange-btn inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold"
              >
                <Download className="h-4 w-4 stroke-[2.4]" />
                <span>Download FORGE {latestVersion}</span>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter hasDiscussions={repo.hasDiscussions} />
    </div>
  );
}
