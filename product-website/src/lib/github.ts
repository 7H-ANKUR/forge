import { SITE } from "./site";

export interface GitHubRepoInfo {
  fullName: string;
  htmlUrl: string;
  defaultBranch: string;
  licenseName: string;
  licenseSpdx: string;
  hasIssues: boolean;
  hasDiscussions: boolean;
  stars: number;
  forks: number;
  openIssues: number;
  pushedAt: string;
  isLive: boolean;
}

export interface ContributorProfile {
  login: string;
  displayName: string;
  avatarUrl: string;
  profileUrl: string;
  contributions: number;
  roleLabel: string;
  areas: string[];
  isOwner: boolean;
}

/**
 * GitHub usernames listed in the Owners section.
 * All other contributors returned by GitHub automatically appear in Contributors
 * until explicitly moved here.
 */
export const OWNER_LOGINS = new Set<string>([
  "7H-ANKUR",
  "anshikabatham",
  "Divyanshi12coder",
]);

/**
 * Verified public metadata snapshot from github.com/repos/7H-ANKUR/forge
 * Used only as a graceful fallback if the public GitHub API is rate-limited or unreachable.
 */
const FALLBACK_REPO: GitHubRepoInfo = {
  fullName: "7H-ANKUR/forge",
  htmlUrl: SITE.repoUrl,
  defaultBranch: "main",
  licenseName: "MIT License",
  licenseSpdx: "MIT",
  hasIssues: true,
  hasDiscussions: false,
  stars: 2,
  forks: 1,
  openIssues: 14,
  pushedAt: "2026-12-30T11:24:36Z",
  isLive: false,
};

/**
 * Verified contributor identities from GitHub API and repository commit history.
 * No fabricated roles, bios, or affiliations.
 */
const KNOWN_CONTRIBUTOR_META: Record<
  string,
  Pick<ContributorProfile, "displayName" | "roleLabel" | "areas">
> = {
  "7H-ANKUR": {
    displayName: "Ankur Pratap Singh",
    roleLabel: "Owner",
    areas: ["Core architecture", "Desktop & Web UI", "Code Graph & Memory"],
  },
  anshikabatham: {
    displayName: "Anshika Batham",
    roleLabel: "Owner",
    areas: ["CLI & TUI", "Documentation", "Provider & Skills workflows"],
  },
  Divyanshi12coder: {
    displayName: "Divyanshi",
    roleLabel: "Owner",
    areas: ["Documentation", "Repository updates"],
  },
};

const FALLBACK_CONTRIBUTORS: ContributorProfile[] = [
  {
    login: "anshikabatham",
    displayName: "Anshika Batham",
    avatarUrl: "https://avatars.githubusercontent.com/u/228495826?v=4",
    profileUrl: "https://github.com/anshikabatham",
    contributions: 25,
    roleLabel: "Owner",
    areas: ["CLI & TUI", "Documentation", "Provider & Skills workflows"],
    isOwner: true,
  },
  {
    login: "7H-ANKUR",
    displayName: "Ankur Pratap Singh",
    avatarUrl: "https://avatars.githubusercontent.com/u/120802497?v=4",
    profileUrl: "https://github.com/7H-ANKUR",
    contributions: 21,
    roleLabel: "Owner",
    areas: ["Core architecture", "Desktop & Web UI", "Code Graph & Memory"],
    isOwner: true,
  },
  {
    login: "Divyanshi12coder",
    displayName: "Divyanshi",
    avatarUrl: "https://avatars.githubusercontent.com/u/216737203?v=4",
    profileUrl: "https://github.com/Divyanshi12coder",
    contributions: 1,
    roleLabel: "Owner",
    areas: ["Documentation", "Repository updates"],
    isOwner: true,
  },
];

export async function getGitHubRepoInfo(): Promise<GitHubRepoInfo> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${SITE.repoOwner}/${SITE.repoName}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "forge-official-website",
        },
        next: { revalidate: 1800 },
      }
    );
    if (!res.ok) return FALLBACK_REPO;
    const data = await res.json();
    return {
      fullName: data.full_name ?? FALLBACK_REPO.fullName,
      htmlUrl: data.html_url ?? FALLBACK_REPO.htmlUrl,
      defaultBranch: data.default_branch ?? "main",
      licenseName: data.license?.name ?? "MIT License",
      licenseSpdx: data.license?.spdx_id ?? "MIT",
      hasIssues: Boolean(data.has_issues),
      hasDiscussions: Boolean(data.has_discussions),
      stars: typeof data.stargazers_count === "number" ? data.stargazers_count : FALLBACK_REPO.stars,
      forks: typeof data.forks_count === "number" ? data.forks_count : FALLBACK_REPO.forks,
      openIssues: typeof data.open_issues_count === "number" ? data.open_issues_count : FALLBACK_REPO.openIssues,
      pushedAt: data.pushed_at ?? FALLBACK_REPO.pushedAt,
      isLive: true,
    };
  } catch {
    return FALLBACK_REPO;
  }
}

export async function getGitHubContributors(): Promise<{
  contributors: ContributorProfile[];
  isLive: boolean;
}> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${SITE.repoOwner}/${SITE.repoName}/contributors?per_page=30`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "forge-official-website",
        },
        next: { revalidate: 1800 },
      }
    );
    if (!res.ok) return { contributors: FALLBACK_CONTRIBUTORS, isLive: false };
    const raw = (await res.json()) as Array<{
      login: string;
      avatar_url: string;
      html_url: string;
      contributions: number;
      type: string;
    }>;
    if (!Array.isArray(raw) || raw.length === 0) {
      return { contributors: FALLBACK_CONTRIBUTORS, isLive: false };
    }
    const contributors: ContributorProfile[] = raw
      .filter((c) => c.type === "User")
      .map((c) => {
        const meta = KNOWN_CONTRIBUTOR_META[c.login];
        return {
          login: c.login,
          displayName: meta?.displayName ?? c.login,
          avatarUrl: c.avatar_url,
          profileUrl: c.html_url,
          contributions: c.contributions,
          roleLabel:
            meta?.roleLabel ??
            (OWNER_LOGINS.has(c.login) ? "Owner" : "Contributor"),
          areas: meta?.areas ?? ["Open-source contribution"],
          isOwner: OWNER_LOGINS.has(c.login),
        };
      });
    return {
      contributors: contributors.length > 0 ? contributors : FALLBACK_CONTRIBUTORS,
      isLive: true,
    };
  } catch {
    return { contributors: FALLBACK_CONTRIBUTORS, isLive: false };
  }
}
