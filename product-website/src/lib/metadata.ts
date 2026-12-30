import type { Metadata } from "next";
import { FAQ_ITEMS, SITE } from "./site";
import type { ContributorProfile } from "./github";

/**
 * Returns the Google Search Console HTML verification token only when a real
 * non-empty value is configured via `GOOGLE_SITE_VERIFICATION`.
 * Refuses literal env-var names or empty whitespace.
 */
export function getGoogleSiteVerificationToken(): string | undefined {
  const token = process.env.GOOGLE_SITE_VERIFICATION?.trim();
  if (!token) return undefined;
  if (
    token === "GOOGLE_SITE_VERIFICATION" ||
    token.startsWith("your-") ||
    token.startsWith("<")
  ) {
    return undefined;
  }
  return token;
}

export function normalizeCanonicalPath(path?: string): string {
  if (!path || path === "/") return "/";
  const withLeadingSlash = path.startsWith("/") ? path : `/${path}`;
  return withLeadingSlash.replace(/\/+$/, "");
}

export function buildCanonicalUrl(path?: string): string {
  const normalized = normalizeCanonicalPath(path);
  return normalized === "/" ? SITE.url : `${SITE.url}${normalized}`;
}

export function buildMetadata(overrides?: {
  title?: string;
  description?: string;
  path?: string;
  noIndex?: boolean;
}): Metadata {
  const isHome = !overrides?.path || overrides.path === "/";
  const title = overrides?.title
    ? `${overrides.title} — ${SITE.name}`
    : `${SITE.name} — Open-Source AI Developer Harness`;
  const description = overrides?.description ?? SITE.description;
  const canonicalUrl = buildCanonicalUrl(overrides?.path);
  const isPreview = process.env.VERCEL_ENV === "preview";
  const shouldIndex = !overrides?.noIndex && !isPreview;
  const verificationToken = isHome ? getGoogleSiteVerificationToken() : undefined;

  return {
    title,
    description,
    applicationName: SITE.name,
    metadataBase: new URL(SITE.url),
    alternates: { canonical: canonicalUrl },
    ...(verificationToken
      ? {
          verification: {
            google: verificationToken,
          },
        }
      : {}),
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: SITE.name,
      type: "website",
      locale: "en_US",
      images: [
        {
          url: "/opengraph-image",
          width: 1200,
          height: 630,
          alt: "FORGE — Open-Source, Local-First, Model-Independent AI Developer Harness",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["/opengraph-image"],
    },
    keywords: [
      "FORGE",
      "open-source AI developer harness",
      "AI coding agent",
      "model-independent AI development",
      "local-first AI developer tools",
      "AI agent orchestration",
      "agent skills",
      "codebase intelligence",
      "MCP integrations",
      "Ollama coding agent",
    ],
    robots: shouldIndex
      ? {
          index: true,
          follow: true,
          googleBot: {
            index: true,
            follow: true,
            "max-image-preview": "large",
            "max-snippet": -1,
            "max-video-preview": -1,
          },
        }
      : {
          index: false,
          follow: false,
        },
  };
}

/**
 * Safely serialize JSON-LD for inline `<script type="application/ld+json">`.
 * Escapes `<` to prevent premature script tag termination.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function buildBreadcrumbStructuredData(
  items: ReadonlyArray<{ name: string; path: string }>
) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: item.name,
      item: buildCanonicalUrl(item.path),
    })),
  };
}

export function buildSiteStructuredData(
  latestVersion: string,
  contributors: ContributorProfile[]
) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE.url}/#website`,
        name: SITE.name,
        alternateName: ["FORGE Developer Harness", "FORGE AI"],
        url: SITE.url,
        description: SITE.description,
        inLanguage: "en",
      },
      {
        "@type": "Organization",
        "@id": `${SITE.url}/#organization`,
        name: SITE.name,
        url: SITE.url,
        logo: `${SITE.url}/branding/forge-logo-icon.svg`,
        description: SITE.positioning,
        sameAs: [SITE.repoUrl],
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE.url}/#software`,
        name: SITE.name,
        alternateName: "FORGE AI Developer Harness",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Windows 10/11 (x64), Linux (x86_64)",
        softwareVersion: latestVersion,
        license: "https://opensource.org/licenses/MIT",
        url: SITE.url,
        description: SITE.description,
        downloadUrl: `${SITE.url}/downloads`,
        codeRepository: SITE.repoUrl,
        isAccessibleForFree: true,
        featureList: [
          "Model-independent routing across cloud providers and local runtimes (Ollama, LM Studio, vLLM, llama.cpp)",
          "Native Rust SQLite FTS5 Agent Skills Vault with Off, Suggest, and Auto routing",
          "Offline web-tree-sitter WASM Code Graph with dependency and impact analysis",
          "Evidence-backed Semantic, Decision, and Episodic Project Memory",
          "Universal MCP Hub with credential templates and per-tool permission guards",
          "Full-screen interactive CLI/TUI with /swarm subagent monitor",
        ],
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE.url}/#faq`,
        mainEntity: FAQ_ITEMS.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
      ...contributors.map((c) => ({
        "@type": "Person",
        name: c.displayName,
        alternateName: c.login,
        url: c.profileUrl,
        image: c.avatarUrl,
        memberOf: { "@id": `${SITE.url}/#organization` },
      })),
    ],
  };
}
