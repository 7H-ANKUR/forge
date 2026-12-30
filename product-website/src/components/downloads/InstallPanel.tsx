"use client";

import { useState } from "react";
import {
  Download,
  Terminal,
  ShieldAlert,
  ShieldCheck,
  ExternalLink,
  Info,
} from "lucide-react";
import type { ForgeRelease, ReleasesPayload } from "@/lib/releases";
import { SITE } from "@/lib/site";
import { CopyButton } from "@/components/ui/CopyButton";

interface InstallPanelProps {
  releases: ReleasesPayload;
  compact?: boolean;
}

type Platform = "windows" | "linux";
type Channel = "stable" | "nightly" | "development";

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

export function InstallPanel({ releases, compact = false }: InstallPanelProps) {
  const [platform, setPlatform] = useState<Platform>("windows");
  const [channel, setChannel] = useState<Channel>("stable");

  const activeRelease: ForgeRelease | null =
    channel === "stable"
      ? releases.latestStable
      : channel === "nightly"
      ? releases.latestPrerelease
      : null;

  const desktopAssets =
    activeRelease?.assets.filter(
      (a) => a.platform === platform && a.kind === "desktop-installer"
    ) ?? [];
  const cliAssets =
    activeRelease?.assets.filter(
      (a) => a.platform === platform && a.kind === "cli-archive"
    ) ?? [];
  const checksumAsset =
    activeRelease?.assets.find((a) => a.kind === "checksum") ?? null;

  const cliCommand =
    platform === "windows" ? SITE.installWindows : SITE.installLinux;

  const manualVerifyCmd =
    platform === "windows"
      ? desktopAssets[0]
        ? `Get-FileHash .\\${desktopAssets[0].name} -Algorithm SHA256`
        : "Get-FileHash .\\forge-*-win-x64-unsigned.exe -Algorithm SHA256"
      : "sha256sum -c SHA256SUMS.txt --ignore-missing";

  return (
    <div className="rounded-2xl border border-[#303640] bg-[#191C21] p-5 sm:p-7">
      {/* Controls bar */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#303640] pb-5 sm:flex-row sm:items-center">
        {/* Platform Switcher */}
        <div
          role="tablist"
          aria-label="Operating system"
          className="inline-flex rounded-lg border border-[#303640] bg-[#14161A] p-1"
        >
          {(["windows", "linux"] as const).map((p) => {
            const active = platform === p;
            return (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPlatform(p)}
                className={`rounded-md px-4 py-1.5 text-sm font-medium capitalize transition-colors ${
                  active
                    ? "bg-[#242830] text-[#F5F5F5] shadow-sm"
                    : "text-[#969DA8] hover:text-[#F5F5F5]"
                }`}
              >
                {p}
              </button>
            );
          })}
        </div>

        {/* Channel Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#666E79]">
            Channel
          </span>
          <div
            role="tablist"
            aria-label="Release channel"
            className="inline-flex rounded-lg border border-[#303640] bg-[#14161A] p-1 text-xs"
          >
            {(["stable", "nightly", "development"] as const).map((c) => {
              const active = channel === c;
              return (
                <button
                  key={c}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setChannel(c)}
                  className={`rounded-md px-3 py-1 font-medium capitalize transition-colors ${
                    active
                      ? "bg-[#242830] text-[#FF8A33]"
                      : "text-[#969DA8] hover:text-[#F5F5F5]"
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Release status meta line */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#969DA8]">
        {channel === "development" ? (
          <div className="flex items-center gap-2">
            <Info className="h-3.5 w-3.5 text-[#FF8A33]" />
            <span>
              Build directly from source on GitHub (<code className="font-mono text-[#F5F5F5]">main</code> / active feature branches)
            </span>
          </div>
        ) : activeRelease ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-mono text-[#F5F5F5]">
              <span
                className={`h-2 w-2 rounded-full ${
                  activeRelease.prerelease ? "bg-[#F59E0B]" : "bg-[#22C55E]"
                }`}
              />
              {activeRelease.tagName}
            </span>
            <span>Published {formatDate(activeRelease.publishedAt)}</span>
            <span className="text-[#666E79]">
              {releases.isLive
                ? "Live from GitHub Releases"
                : "Verified release snapshot (offline fallback)"}
            </span>
          </div>
        ) : (
          <span>No published release in this channel yet.</span>
        )}

        <a
          href={activeRelease?.htmlUrl ?? SITE.releasesUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-medium text-[#FF8A33] hover:text-[#FF6A1A]"
        >
          Release notes
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {/* Content Grid */}
      {channel === "development" ? (
        <div className="mt-6 rounded-xl border border-[#303640] bg-[#14161A] p-5">
          <h3 className="text-base font-semibold text-[#F5F5F5]">
            Build FORGE from source
          </h3>
          <p className="mt-1.5 text-sm text-[#969DA8]">
            For contributors and developers testing unreleased branches (such as Phase 8 hardening work). Requires Git, Node.js, and pnpm.
          </p>
          <div className="mt-4 overflow-x-auto rounded-lg border border-[#303640] bg-[#111215] p-3.5 font-mono text-xs leading-relaxed text-[#F5F5F5]">
            <pre>{`git clone ${SITE.repoUrl}.git
cd forge
pnpm install
pnpm run forge:build:cli
pnpm forge --help`}</pre>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <CopyButton
              value={`git clone ${SITE.repoUrl}.git && cd forge && pnpm install && pnpm run forge:build:cli`}
              label="Copy build commands"
            />
            <a
              href={SITE.repoUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#303640] bg-[#1F232A] px-3 py-1.5 text-xs font-medium text-[#F5F5F5] hover:border-[#FF6A1A]/60"
            >
              Browse repository
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      ) : (
        <div className="mt-6 grid gap-5 lg:grid-cols-2">
          {/* Desktop Download Card */}
          <div className="flex flex-col rounded-xl border border-[#303640] bg-[#14161A] p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#FF8A33]">
                  Desktop Application
                </p>
                <h3 className="mt-1 text-lg font-semibold text-[#F5F5F5]">
                  FORGE for {platform === "windows" ? "Windows" : "Linux"}
                </h3>
              </div>
              <span className="rounded-md border border-[#303640] bg-[#1F232A] px-2.5 py-1 font-mono text-[11px] text-[#969DA8]">
                {platform === "windows" ? "x64 · .exe" : "x86_64 · AppImage"}
              </span>
            </div>

            {desktopAssets.length > 0 ? (
              <div className="mt-4 space-y-4">
                {desktopAssets.map((asset) => (
                  <div
                    key={asset.name}
                    className="rounded-lg border border-[#303640]/80 bg-[#191C21] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="break-all font-mono text-xs text-[#F5F5F5]">
                        {asset.name}
                      </code>
                      <span className="font-mono text-xs text-[#969DA8] tabular-nums">
                        {asset.sizeLabel}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]">
                      <span className="text-[#969DA8]">
                        Arch: <strong className="font-mono text-[#F5F5F5]">{asset.arch}</strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        {asset.signed ? (
                          <>
                            <ShieldCheck className="h-3.5 w-3.5 text-[#22C55E]" />
                            <span className="text-[#22C55E]">Signed</span>
                          </>
                        ) : (
                          <>
                            <ShieldAlert className="h-3.5 w-3.5 text-[#F59E0B]" />
                            <span className="text-[#F59E0B]">Unsigned build</span>
                          </>
                        )}
                      </span>
                    </div>

                    {asset.sha256 ? (
                      <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-[#303640] bg-[#14161A] px-2.5 py-1.5">
                        <code className="truncate font-mono text-[10.5px] text-[#969DA8] tabular-nums">
                          SHA-256: {asset.sha256}
                        </code>
                        <CopyButton value={asset.sha256} label="Copy" />
                      </div>
                    ) : (
                      <p className="mt-2.5 text-[11px] text-[#666E79]">
                        No standalone SHA-256 file published for this prerelease asset.
                      </p>
                    )}

                    <div className="mt-4 flex flex-wrap items-center gap-2.5">
                      <a
                        href={asset.downloadUrl}
                        className="forge-orange-btn inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold"
                      >
                        <Download className="h-3.5 w-3.5 stroke-[2.5]" />
                        Download {platform === "windows" ? "Installer" : "AppImage"}
                      </a>
                      {checksumAsset && (
                        <a
                          href={checksumAsset.downloadUrl}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#303640] bg-[#242830] px-3 py-2 text-xs font-medium text-[#F5F5F5] hover:border-[#FF6A1A]/60"
                        >
                          SHA256SUMS.txt
                        </a>
                      )}
                    </div>
                  </div>
                ))}

                {platform === "windows" && (
                  <p className="text-[11.5px] leading-relaxed text-[#666E79]">
                    Windows builds are currently unsigned, so SmartScreen may show an &ldquo;Unknown publisher&rdquo; prompt. Close any running <code className="font-mono text-[#969DA8]">FORGE.exe</code> before upgrading and verify the SHA-256 checksum first.
                  </p>
                )}
                {platform === "linux" && (
                  <p className="text-[11.5px] leading-relaxed text-[#666E79]">
                    Debian (<code className="font-mono text-[#969DA8]">.deb</code>) and ARM64 packages are not yet published for this release. Make the AppImage executable with <code className="font-mono text-[#969DA8]">chmod +x</code>.
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-4 rounded-lg border border-[#303640] bg-[#191C21] p-4 text-sm text-[#969DA8]">
                No {platform} desktop artifact is attached to{" "}
                <code className="font-mono text-[#F5F5F5]">
                  {activeRelease?.tagName ?? "this release"}
                </code>
                . Check the{" "}
                <a
                  href={SITE.releasesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#FF8A33] underline underline-offset-4"
                >
                  GitHub Releases page
                </a>{" "}
                or switch to the Stable channel.
              </div>
            )}
          </div>

          {/* Standalone CLI Installation Card */}
          <div className="flex flex-col rounded-xl border border-[#303640] bg-[#14161A] p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#FF8A33]">
                  Standalone CLI &amp; TUI
                </p>
                <h3 className="mt-1 flex items-center gap-2 text-lg font-semibold text-[#F5F5F5]">
                  <Terminal className="h-4 w-4 text-[#FF8A33]" />
                  {platform === "windows" ? "PowerShell Install" : "POSIX Shell Install"}
                </h3>
              </div>
              <span className="rounded-md border border-[#303640] bg-[#1F232A] px-2.5 py-1 font-mono text-[11px] text-[#969DA8]">
                No {platform === "windows" ? "Admin" : "sudo"}
              </span>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#969DA8]">
              {platform === "windows"
                ? "Installs per-user to %LOCALAPPDATA%\\Programs\\FORGE-CLI\\bin and verifies SHA-256 before extracting."
                : "Installs to ~/.local/share/forge-cli and links forge and dsh into ~/.local/bin after SHA-256 verification."}
            </p>

            {/* One-line command */}
            <div className="mt-4 flex items-start justify-between gap-2.5 rounded-lg border border-[#303640] bg-[#111215] p-3">
              <code className="break-all font-mono text-[11px] leading-relaxed text-[#F5F5F5]">
                {cliCommand}
              </code>
              <CopyButton value={cliCommand} label="Copy" />
            </div>

            {/* Honest status note about CLI archive in published release */}
            {cliAssets.length === 0 ? (
              <div className="mt-3 rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/5 px-3 py-2 text-[11.5px] leading-relaxed text-[#D8B467]">
                <strong>Release note:</strong> Standalone CLI archives (
                <code className="font-mono">
                  {platform === "windows"
                    ? "forge-windows-x64.zip"
                    : "forge-linux-x64.tar.gz"}
                </code>
                ) are not attached to <code className="font-mono">{activeRelease?.tagName ?? "v0.3.0"}</code> on GitHub Releases yet. Until published, install via Desktop or build the CLI from source.
              </div>
            ) : (
              <div className="mt-3 rounded-lg border border-[#303640] bg-[#191C21] p-3 text-xs">
                {cliAssets.map((a) => (
                  <div key={a.name} className="flex items-center justify-between gap-2">
                    <code className="font-mono text-[#F5F5F5]">{a.name}</code>
                    <a
                      href={a.downloadUrl}
                      className="font-medium text-[#FF8A33] hover:text-[#FF6A1A]"
                    >
                      Download ({a.sizeLabel})
                    </a>
                  </div>
                ))}
              </div>
            )}

            {!compact && (
              <div className="mt-4 border-t border-[#303640]/80 pt-4">
                <p className="font-mono text-[10.5px] uppercase tracking-wider text-[#666E79]">
                  Manual SHA-256 verification
                </p>
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[#303640] bg-[#111215] px-3 py-2">
                  <code className="break-all font-mono text-[10.5px] leading-relaxed text-[#969DA8]">
                    {manualVerifyCmd}
                  </code>
                  <CopyButton value={manualVerifyCmd} label="Copy" />
                </div>
              </div>
            )}

            <div className="mt-auto pt-4 text-[11.5px] text-[#666E79]">
              ARM64 (<code className="font-mono">win-arm64</code>,{" "}
              <code className="font-mono">linux-arm64</code>) builds are not yet
              published.{" "}
              <a
                href={`${SITE.docsBaseUrl}/forge-cli-distribution.md`}
                target="_blank"
                rel="noreferrer"
                className="text-[#969DA8] underline decoration-[#303640] underline-offset-4 hover:text-[#F5F5F5]"
              >
                Full installation guide
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
