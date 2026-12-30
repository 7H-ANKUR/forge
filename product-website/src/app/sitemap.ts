import type { MetadataRoute } from "next";
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildCanonicalUrl } from "@/lib/metadata";

interface RouteEntry {
  readonly path: string;
  readonly sourceFile: string;
  readonly changeFrequency: NonNullable<
    MetadataRoute.Sitemap[number]["changeFrequency"]
  >;
  readonly priority: number;
}

const PUBLIC_ROUTES: readonly RouteEntry[] = [
  { path: "/", sourceFile: "page.tsx", changeFrequency: "weekly", priority: 1.0 },
  { path: "/downloads", sourceFile: "downloads/page.tsx", changeFrequency: "weekly", priority: 0.9 },
  { path: "/docs", sourceFile: "docs/page.tsx", changeFrequency: "weekly", priority: 0.8 },
  { path: "/community", sourceFile: "community/page.tsx", changeFrequency: "monthly", priority: 0.7 },
  { path: "/contributors", sourceFile: "contributors/page.tsx", changeFrequency: "monthly", priority: 0.6 },
  { path: "/privacy", sourceFile: "privacy/page.tsx", changeFrequency: "monthly", priority: 0.5 },
];

function realLastModified(relativePath: string): Date | undefined {
  try {
    return statSync(join(/*turbopackIgnore: true*/ process.cwd(), "src", "app", relativePath)).mtime;
  } catch {
    return undefined;
  }
}

export default function sitemap(): MetadataRoute.Sitemap {
  if (process.env.VERCEL_ENV === "preview") {
    return [];
  }

  return PUBLIC_ROUTES.map((route) => {
    const lastModified = realLastModified(route.sourceFile);
    return {
      url: buildCanonicalUrl(route.path),
      ...(lastModified ? { lastModified } : {}),
      changeFrequency: route.changeFrequency,
      priority: route.priority,
    };
  });
}
