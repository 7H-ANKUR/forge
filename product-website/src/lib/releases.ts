import { SITE } from "./site";

export interface ReleaseAsset {
  name: string;
  sizeBytes: number;
  sizeLabel: string;
  downloadUrl: string;
  sha256?: string;
  platform: "windows" | "linux" | "checksum" | "other";
  kind: "desktop-installer" | "cli-archive" | "checksum" | "blockmap" | "other";
  arch: string;
  signed: boolean;
}

export interface ForgeRelease {
  tagName: string;
  name: string;
  channel: "stable" | "nightly";
  prerelease: boolean;
  publishedAt: string;
  htmlUrl: string;
  assets: ReleaseAsset[];
}

export interface ReleasesPayload {
  latestStable: ForgeRelease | null;
  latestPrerelease: ForgeRelease | null;
  allReleases: ForgeRelease[];
  isLive: boolean;
  fetchedAt: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = bytes / 1024;
  return `${Math.round(kb)} KB`;
}

function classifyAsset(name: string): Pick<ReleaseAsset, "platform" | "kind" | "arch" | "signed"> {
  const lower = name.toLowerCase();
  const signed = !lower.includes("unsigned");
  if (lower === "sha256sums.txt") {
    return { platform: "checksum", kind: "checksum", arch: "all", signed: false };
  }
  if (lower.endsWith(".blockmap")) {
    return { platform: lower.includes("win") ? "windows" : "other", kind: "blockmap", arch: "x64", signed: false };
  }
  if (lower.endsWith(".exe")) {
    return { platform: "windows", kind: "desktop-installer", arch: "x64", signed };
  }
  if (lower.endsWith(".appimage") || lower.endsWith(".deb")) {
    return { platform: "linux", kind: "desktop-installer", arch: "x86_64", signed };
  }
  if (lower.includes("win") && lower.endsWith(".zip")) {
    return { platform: "windows", kind: "cli-archive", arch: "x64", signed };
  }
  if (lower.includes("linux") && lower.endsWith(".tar.gz")) {
    return { platform: "linux", kind: "cli-archive", arch: "x86_64", signed };
  }
  return { platform: "other", kind: "other", arch: "unknown", signed };
}

function parseChecksums(text: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (match) {
      map[match[2].trim()] = match[1].toLowerCase();
    }
  }
  return map;
}

/**
 * Verified snapshot from https://api.github.com/repos/7H-ANKUR/forge/releases
 * and SHA256SUMS.txt fetched on 2026-12-30.
 */
const FALLBACK_RELEASES: ForgeRelease[] = [
  {
    tagName: "v0.3.0",
    name: "FORGE v0.3.0",
    channel: "stable",
    prerelease: false,
    publishedAt: "2026-12-28T13:42:15Z",
    htmlUrl: "https://github.com/7H-ANKUR/forge/releases/tag/v0.3.0",
    assets: [
      {
        name: "forge-0.3.0-rc.4-win-x64-unsigned.exe",
        sizeBytes: 342018734,
        sizeLabel: "326.2 MB",
        downloadUrl:
          "https://github.com/7H-ANKUR/forge/releases/download/v0.3.0/forge-0.3.0-rc.4-win-x64-unsigned.exe",
        sha256: "481adea59c573db9965b207568c2942ac15d87f00a4129b1503d4d6bc372f271",
        platform: "windows",
        kind: "desktop-installer",
        arch: "x64",
        signed: false,
      },
      {
        name: "forge-0.3.0-rc.4-linux-x86_64-unsigned.AppImage",
        sizeBytes: 416656337,
        sizeLabel: "397.4 MB",
        downloadUrl:
          "https://github.com/7H-ANKUR/forge/releases/download/v0.3.0/forge-0.3.0-rc.4-linux-x86_64-unsigned.AppImage",
        sha256: "bf32fb0a439db80432f6a62e1162d46f05d32f0e25daa229778bc1e93c61feaf",
        platform: "linux",
        kind: "desktop-installer",
        arch: "x86_64",
        signed: false,
      },
      {
        name: "SHA256SUMS.txt",
        sizeBytes: 331,
        sizeLabel: "1 KB",
        downloadUrl:
          "https://github.com/7H-ANKUR/forge/releases/download/v0.3.0/SHA256SUMS.txt",
        platform: "checksum",
        kind: "checksum",
        arch: "all",
        signed: false,
      },
      {
        name: "forge-0.3.0-rc.4-win-x64-unsigned.exe.blockmap",
        sizeBytes: 352825,
        sizeLabel: "345 KB",
        downloadUrl:
          "https://github.com/7H-ANKUR/forge/releases/download/v0.3.0/forge-0.3.0-rc.4-win-x64-unsigned.exe.blockmap",
        sha256: "979d82b089c05a66ac8fed4e03329e7e8549282495cc10f39b9456ff675d9e80",
        platform: "windows",
        kind: "blockmap",
        arch: "x64",
        signed: false,
      },
    ],
  },
  {
    tagName: "v0.3.0-rc.4",
    name: "FORGE v0.3.0-rc.4",
    channel: "nightly",
    prerelease: true,
    publishedAt: "2026-12-18T10:43:58Z",
    htmlUrl: "https://github.com/7H-ANKUR/forge/releases/tag/v0.3.0-rc.4",
    assets: [
      {
        name: "forge-0.3.0-rc.4-win-x64-unsigned.exe",
        sizeBytes: 336714909,
        sizeLabel: "321.1 MB",
        downloadUrl:
          "https://github.com/7H-ANKUR/forge/releases/download/v0.3.0-rc.4/forge-0.3.0-rc.4-win-x64-unsigned.exe",
        platform: "windows",
        kind: "desktop-installer",
        arch: "x64",
        signed: false,
      },
    ],
  },
];

export async function getForgeReleases(): Promise<ReleasesPayload> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${SITE.repoOwner}/${SITE.repoName}/releases?per_page=10`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "forge-official-website",
        },
        next: { revalidate: 900 },
      }
    );

    if (!res.ok) {
      return {
        latestStable: FALLBACK_RELEASES[0],
        latestPrerelease: FALLBACK_RELEASES[1],
        allReleases: FALLBACK_RELEASES,
        isLive: false,
        fetchedAt: new Date().toISOString(),
      };
    }

    const raw = (await res.json()) as Array<{
      tag_name: string;
      name: string | null;
      prerelease: boolean;
      draft: boolean;
      published_at: string;
      html_url: string;
      assets: Array<{
        name: string;
        size: number;
        browser_download_url: string;
      }>;
    }>;

    const published = raw.filter((r) => !r.draft);
    if (published.length === 0) {
      return {
        latestStable: null,
        latestPrerelease: null,
        allReleases: [],
        isLive: true,
        fetchedAt: new Date().toISOString(),
      };
    }

    const parsedReleases: ForgeRelease[] = await Promise.all(
      published.map(async (r) => {
        const checksumAsset = r.assets.find(
          (a) => a.name.toLowerCase() === "sha256sums.txt"
        );
        let checksumMap: Record<string, string> = {};
        if (checksumAsset) {
          try {
            const csRes = await fetch(checksumAsset.browser_download_url, {
              next: { revalidate: 900 },
            });
            if (csRes.ok) {
              checksumMap = parseChecksums(await csRes.text());
            }
          } catch {
            // Keep release even if checksum file temporarily fails
          }
        }

        const assets: ReleaseAsset[] = r.assets.map((a) => {
          const info = classifyAsset(a.name);
          return {
            name: a.name,
            sizeBytes: a.size,
            sizeLabel: formatBytes(a.size),
            downloadUrl: a.browser_download_url,
            sha256: checksumMap[a.name],
            ...info,
          };
        });

        return {
          tagName: r.tag_name,
          name: r.name || r.tag_name,
          channel: r.prerelease ? "nightly" : "stable",
          prerelease: r.prerelease,
          publishedAt: r.published_at,
          htmlUrl: r.html_url,
          assets,
        };
      })
    );

    const latestStable = parsedReleases.find((r) => !r.prerelease) ?? null;
    const latestPrerelease = parsedReleases.find((r) => r.prerelease) ?? null;

    return {
      latestStable,
      latestPrerelease,
      allReleases: parsedReleases,
      isLive: true,
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return {
      latestStable: FALLBACK_RELEASES[0],
      latestPrerelease: FALLBACK_RELEASES[1],
      allReleases: FALLBACK_RELEASES,
      isLive: false,
      fetchedAt: new Date().toISOString(),
    };
  }
}
