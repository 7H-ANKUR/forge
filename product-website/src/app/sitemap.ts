import type { MetadataRoute } from "next";
import { SITE } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const routes = [
    "",
    "/downloads",
    "/docs",
    "/contributors",
    "/community",
    "/privacy",
  ];
  return routes.map((route) => ({
    url: `${SITE.url}${route}`,
    lastModified: now,
    changeFrequency: route === "" || route === "/downloads" ? "weekly" : "monthly",
    priority: route === "" ? 1.0 : route === "/downloads" ? 0.9 : 0.7,
  }));
}
