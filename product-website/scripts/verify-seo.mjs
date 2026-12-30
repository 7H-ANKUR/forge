#!/usr/bin/env node
/**
 * Automated SEO, crawlability, metadata, sitemap, robots, and JSON-LD verifier
 * for the FORGE website.
 *
 * Usage:
 *   node scripts/verify-seo.mjs --url http://127.0.0.1:3000
 *   node scripts/verify-seo.mjs --url https://YOUR_DOMAIN --expect-canonical https://YOUR_DOMAIN
 *   node scripts/verify-seo.mjs --url https://YOUR_DOMAIN --expect-verification <token>
 */

const args = process.argv.slice(2);
function getArg(flag, fallback) {
  const idx = args.indexOf(flag);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  return fallback;
}

const baseUrl = getArg("--url", "http://127.0.0.1:3000").replace(/\/+$/, "");
const expectCanonicalBase = getArg("--expect-canonical", "").replace(/\/+$/, "");
const expectVerification = getArg("--expect-verification", "");

const ROUTES = ["/", "/downloads", "/docs", "/community", "/contributors", "/privacy"];

const failures = [];
const warnings = [];
const titles = new Map();
const descriptions = new Map();

function fail(msg) {
  failures.push(msg);
  console.error(`  FAIL: ${msg}`);
}
function pass(msg) {
  console.log(`  PASS: ${msg}`);
}
function warn(msg) {
  warnings.push(msg);
  console.warn(`  WARN: ${msg}`);
}

function matchTag(html, regex) {
  const m = regex.exec(html);
  return m?.[1]?.trim() ?? null;
}

function decodeHtml(str) {
  return str
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

async function checkRoute(route) {
  const url = `${baseUrl}${route}`;
  const res = await fetch(url, { redirect: "manual" });
  if (res.status !== 200) {
    fail(`${route} returned HTTP ${res.status} (expected 200)`);
    return;
  }
  const html = await res.text();
  pass(`${route} -> HTTP 200 (${html.length} bytes)`);

  const title = matchTag(html, /<title[^>]*>([^<]+)<\/title>/i);
  if (!title) fail(`${route}: missing <title>`);
  else {
    const cleanTitle = decodeHtml(title);
    if (titles.has(cleanTitle)) fail(`${route}: duplicate <title> "${cleanTitle}" (same as ${titles.get(cleanTitle)})`);
    else titles.set(cleanTitle, route);
    pass(`${route}: title="${cleanTitle}"`);
  }

  const desc =
    matchTag(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ??
    matchTag(html, /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
  if (!desc) fail(`${route}: missing meta description`);
  else {
    const cleanDesc = decodeHtml(desc);
    if (descriptions.has(cleanDesc)) fail(`${route}: duplicate meta description (same as ${descriptions.get(cleanDesc)})`);
    else descriptions.set(cleanDesc, route);
  }

  const canonical =
    matchTag(html, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) ??
    matchTag(html, /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  if (!canonical) fail(`${route}: missing <link rel="canonical">`);
  else if (expectCanonicalBase) {
    const expected = route === "/" ? expectCanonicalBase : `${expectCanonicalBase}${route}`;
    if (canonical !== expected && canonical !== `${expected}/`) {
      fail(`${route}: canonical "${canonical}" !== expected "${expected}"`);
    }
  } else if (/-git-.*\.vercel\.app|localhost|127\.0\.0\.1/.test(canonical)) {
    warn(`${route}: canonical uses non-production host "${canonical}" (set NEXT_PUBLIC_SITE_URL for production)`);
  }

  const h1 = matchTag(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (!h1) fail(`${route}: missing <h1> in initial SSR HTML`);

  const ogTitle = matchTag(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const ogDesc = matchTag(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  const ogUrl = matchTag(html, /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i);
  const ogImg = matchTag(html, /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  const twCard = matchTag(html, /<meta[^>]+name=["']twitter:card["'][^>]+content=["']([^"']+)["']/i);
  if (!ogTitle || !ogDesc || !ogUrl || !ogImg || !twCard) {
    fail(`${route}: incomplete OpenGraph/Twitter tags (og:title=${!!ogTitle}, og:desc=${!!ogDesc}, og:url=${!!ogUrl}, og:image=${!!ogImg}, twitter:card=${!!twCard})`);
  }

  const gscMeta =
    matchTag(html, /<meta[^>]+name=["']google-site-verification["'][^>]+content=["']([^"']*)["']/i) ??
    matchTag(html, /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']google-site-verification["']/i);
  if (route === "/") {
    if (expectVerification) {
      if (gscMeta !== expectVerification) {
        fail(`/: google-site-verification meta "${gscMeta ?? "(missing)"}" !== expected token`);
      } else {
        pass(`/: google-site-verification meta matches expected token`);
      }
    } else if (gscMeta !== null && (gscMeta === "" || gscMeta === "GOOGLE_SITE_VERIFICATION")) {
      fail(`/: invalid google-site-verification meta value "${gscMeta}"`);
    }
  }

  // Check images for missing alt attributes
  const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
  for (const tag of imgTags) {
    if (!/\balt=/i.test(tag)) {
      fail(`${route}: <img> missing alt attribute: ${tag.slice(0, 120)}`);
    }
  }

  // Validate JSON-LD blocks
  const jsonLdBlocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  if (jsonLdBlocks.length === 0) {
    fail(`${route}: missing JSON-LD structured data`);
  } else {
    for (const block of jsonLdBlocks) {
      try {
        const parsed = JSON.parse(block[1]);
        if (parsed["@context"] !== "https://schema.org") {
          fail(`${route}: JSON-LD @context is not https://schema.org`);
        }
        if (route === "/") {
          const graphTypes = new Set((parsed["@graph"] ?? []).map((n) => n["@type"]));
          for (const required of ["WebSite", "Organization", "SoftwareApplication", "FAQPage"]) {
            if (!graphTypes.has(required)) fail(`/: JSON-LD missing @type ${required}`);
          }
          if (graphTypes.size >= 4) pass(`/: JSON-LD valid (${[...graphTypes].join(", ")})`);
        } else if (parsed["@type"] === "BreadcrumbList") {
          pass(`${route}: JSON-LD BreadcrumbList valid`);
        }
      } catch (err) {
        fail(`${route}: invalid JSON-LD (${err instanceof Error ? err.message : String(err)})`);
      }
    }
  }
}

async function checkRobots() {
  const res = await fetch(`${baseUrl}/robots.txt`);
  if (res.status !== 200) {
    fail(`/robots.txt returned HTTP ${res.status}`);
    return;
  }
  const text = await res.text();
  if (!/User-Agent:\s*\*/i.test(text) || !/Allow:\s*\//i.test(text)) {
    fail(`/robots.txt missing User-Agent: * / Allow: /`);
    return;
  }
  if (!/Sitemap:\s*https?:\/\//i.test(text)) {
    fail(`/robots.txt missing Sitemap directive`);
    return;
  }
  pass(`/robots.txt -> HTTP 200 with Allow: / and Sitemap`);
}

async function checkSitemap() {
  const res = await fetch(`${baseUrl}/sitemap.xml`);
  if (res.status !== 200) {
    fail(`/sitemap.xml returned HTTP ${res.status}`);
    return;
  }
  const xml = await res.text();
  if (!xml.includes("<urlset") || !xml.includes("</urlset>")) {
    fail(`/sitemap.xml is not valid urlset XML`);
    return;
  }
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  if (locs.length !== ROUTES.length) {
    fail(`/sitemap.xml has ${locs.length} URLs (expected ${ROUTES.length})`);
    return;
  }
  const unique = new Set(locs);
  if (unique.size !== locs.length) fail(`/sitemap.xml contains duplicate URLs`);
  for (const loc of locs) {
    if (/localhost|127\.0\.0\.1|-git-.*\.vercel\.app/.test(loc)) {
      fail(`/sitemap.xml contains non-production host: ${loc}`);
    }
  }
  pass(`/sitemap.xml -> HTTP 200 valid XML with ${locs.length} canonical URLs`);
}

async function checkAssetsAnd404() {
  for (const path of ["/opengraph-image", "/apple-icon", "/manifest.webmanifest", "/llms.txt"]) {
    const res = await fetch(`${baseUrl}${path}`, { redirect: "manual" });
    if (res.status !== 200) fail(`${path} returned HTTP ${res.status}`);
    else pass(`${path} -> HTTP 200 (${res.headers.get("content-type") ?? "unknown"})`);
  }

  const missing = await fetch(`${baseUrl}/this-route-should-not-exist-404-check`, { redirect: "manual" });
  if (missing.status !== 404) {
    fail(`nonexistent route returned HTTP ${missing.status} (expected genuine 404)`);
  } else {
    pass(`nonexistent route -> genuine HTTP 404`);
  }
}

console.log(`Verifying FORGE SEO at ${baseUrl}\n`);
for (const route of ROUTES) {
  await checkRoute(route);
}
await checkRobots();
await checkSitemap();
await checkAssetsAnd404();

console.log(`\nSummary: ${failures.length} failure(s), ${warnings.length} warning(s).`);
if (failures.length > 0) process.exit(1);
