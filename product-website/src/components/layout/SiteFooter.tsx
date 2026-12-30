import Link from "next/link";
import { SITE } from "@/lib/site";
import { ForgeWordmark } from "@/components/brand/ForgeMark";
import { MonumentalFooterWordmark } from "@/components/motion/MonumentalFooterWordmark";

interface SiteFooterProps {
  hasDiscussions?: boolean;
}

export function SiteFooter({ hasDiscussions = false }: SiteFooterProps) {
  return (
    <footer className="border-t border-[#232730] bg-[#0E0F12]">
      <div className="mx-auto max-w-7xl px-5 py-16 sm:px-8 lg:px-12">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-6">
          {/* Brand */}
          <div className="lg:col-span-2">
            <Link href="/" aria-label="FORGE Home">
              <ForgeWordmark markSize={22} />
            </Link>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-[#7F8794]">
              India&apos;s first open-source, local-first, model-independent AI
              developer harness. Built in India. Open to the world.
            </p>
            <p className="mt-4 font-mono text-[11px] uppercase tracking-[0.12em] text-[#555C68]">
              {SITE.tagline}
            </p>
          </div>

          {/* Product */}
          <div>
            <h3 className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#F5F5F5]">
              Product
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-[#7F8794]">
              <li><Link href="/#features" className="hover:text-[#F5F5F5]">Features</Link></li>
              <li><Link href="/#cli-desktop" className="hover:text-[#F5F5F5]">Desktop</Link></li>
              <li><Link href="/#cli-desktop" className="hover:text-[#F5F5F5]">CLI</Link></li>
              <li><Link href="/downloads" className="hover:text-[#F5F5F5]">Downloads</Link></li>
            </ul>
          </div>

          {/* Developers */}
          <div>
            <h3 className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#F5F5F5]">
              Developers
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-[#7F8794]">
              <li><Link href="/docs" className="hover:text-[#F5F5F5]">Documentation</Link></li>
              <li><a href={SITE.repoUrl} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">GitHub</a></li>
              <li><a href={SITE.contributingUrl} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">Contributing</a></li>
              <li><a href={`${SITE.docsBaseUrl}/implementation-map.md`} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">Architecture</a></li>
            </ul>
          </div>

          {/* Community */}
          <div>
            <h3 className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#F5F5F5]">
              Community
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-[#7F8794]">
              <li><Link href="/contributors" className="hover:text-[#F5F5F5]">Contributors</Link></li>
              {hasDiscussions && (
                <li><a href={`${SITE.repoUrl}/discussions`} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">Discussions</a></li>
              )}
              <li><a href={SITE.issuesUrl} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">Issues</a></li>
              <li><a href={SITE.safetyUrl} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">Security</a></li>
            </ul>
          </div>

          {/* Project */}
          <div>
            <h3 className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#F5F5F5]">
              Project
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm text-[#7F8794]">
              <li><a href={SITE.licenseUrl} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">License (MIT)</a></li>
              <li><Link href="/privacy" className="hover:text-[#F5F5F5]">Privacy &amp; Safety</Link></li>
              <li><a href={SITE.thirdPartyUrl} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">Third-party notices</a></li>
              <li><a href={SITE.releasesUrl} target="_blank" rel="noreferrer" className="hover:text-[#F5F5F5]">Release history</a></li>
            </ul>
          </div>
        </div>

        <div className="mt-14 flex flex-col items-start justify-between gap-4 border-t border-[#232730] pt-6 text-xs text-[#555C68] sm:flex-row sm:items-center">
          <p>
            MIT License · Built on{" "}
            <a href={SITE.upstreamUrl} target="_blank" rel="noreferrer" className="text-[#8E96A3] underline decoration-[#303640] underline-offset-4 hover:text-[#F5F5F5]">DeepSeek Harness</a>{" "}
            and{" "}
            <a href={SITE.cordisUrl} target="_blank" rel="noreferrer" className="text-[#8E96A3] underline decoration-[#303640] underline-offset-4 hover:text-[#F5F5F5]">Cordis</a>.
          </p>
          <p className="font-mono text-[11px] uppercase tracking-[0.1em]">
            No mandatory cloud sign-in · Local-first
          </p>
        </div>
      </div>

      {/* Monumental scroll-gliding FORGE footer wordmark */}
      <MonumentalFooterWordmark />
    </footer>
  );
}
