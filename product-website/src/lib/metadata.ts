import type { Metadata } from "next";
import { FAQ_ITEMS, SITE } from "./site";
import type { ContributorProfile } from "./github";

export function buildMetadata(overrides?: {
  title?: string;
  description?: string;
  path?: string;
}): Metadata {
  const title = overrides?.title
    ? `${overrides.title} — ${SITE.name}`
    : `${SITE.name} — India's First Open-Source AI Developer Harness`;
  const description = overrides?.description ?? SITE.description;
  const url = `${SITE.url}${overrides?.path ?? ""}`;

  return {
    title,
    description,
    metadataBase: new URL(SITE.url),
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: SITE.name,
      type: "website",
      locale: "en_IN",
      images: [
        {
          url: "/screenshots/desktop-workspace.png",
          width: 1280,
          height: 1024,
          alt: "FORGE — India's first open-source, local-first, model-independent AI developer harness",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["/screenshots/desktop-workspace.png"],
    },
    keywords: [
      "FORGE",
      "FORGE AI",
      "India's first AI developer harness",
      "India's first open-source AI developer harness",
      "Indian AI developer harness",
      "AI developer harness",
      "AI coding harness",
      "open source AI coding",
      "local-first AI",
      "model-independent AI harness",
      "Ollama",
      "MCP",
      "code graph",
      "project memory",
      "agent skills",
    ],
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
    },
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
        alternateName: ["FORGE AI", "FORGE Developer Harness"],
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
        foundingLocation: {
          "@type": "Country",
          name: "India",
        },
        areaServed: "Worldwide",
        description: SITE.positioning,
        sameAs: [SITE.repoUrl],
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE.url}/#software`,
        name: SITE.name,
        alternateName: "FORGE AI Developer Harness",
        applicationCategory: "DeveloperApplication",
        applicationSubCategory: "AI Developer Harness",
        operatingSystem: "Windows 10/11 (x64), Linux (x86_64)",
        softwareVersion: latestVersion,
        license: "https://opensource.org/licenses/MIT",
        description: SITE.description,
        abstract: SITE.positioning,
        downloadUrl: `${SITE.url}/downloads`,
        codeRepository: SITE.repoUrl,
        isAccessibleForFree: true,
        countryOfOrigin: {
          "@type": "Country",
          name: "India",
        },
        featureList: [
          "Model-independent routing across 13 cloud providers and 5 local runtimes (Ollama, LM Studio, vLLM, llama.cpp)",
          "Native Rust SQLite FTS5 Agent Skills Vault with Off, Suggest, and Auto routing",
          "Offline web-tree-sitter WASM Code Graph with dependency and impact analysis",
          "Evidence-backed Semantic, Decision, and Episodic Project Memory",
          "Universal MCP Hub with credential templates and per-tool permission guards",
          "Full-screen interactive CLI/TUI with /swarm multi-agent monitor",
        ],
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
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
