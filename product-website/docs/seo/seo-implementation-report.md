# FORGE Website — SEO Implementation & Verification Report

- **Date:** 2026-12-30
- **Website repository path:** `C:\Users\ankur\OneDrive\Documents\projects\forge website` (note: separate from `origin/website-deploy` in `7H-ANKUR/forge`, which deploys `product-website/` to Vercel)
- **Production URL confirmed:** `https://forge-product-website.vercel.app` (public `HTTP/1.1 200 OK`, no SSO redirect, no `X-Robots-Tag: noindex`).
  - **Live before-deploy check (`verify-seo.mjs`):** `8 failure(s)` — live site still serves the older `origin/website-deploy` build (missing `/opengraph-image`, `/apple-icon`, `/manifest.webmanifest`, and `BreadcrumbList` JSON-LD on all 5 subpages; old `robots.txt` `Host:` and `sitemap.xml` fake timestamps).
  - **Preview URL earlier audited:** `https://forge-product-website-git-websi-3a3432-ankurs-projects-812faec1.vercel.app/` (`302 -> vercel.com/sso-api`, `X-Robots-Tag: noindex`).

---

## 1. Website Framework & Rendering Strategy

- **Framework:** Next.js `16.5.3` (App Router, Turbopack), React `19.3.1`, TypeScript `5.8`, Tailwind CSS `4.3.5`.
- **Rendering:** Static prerendering with ISR (`revalidate` 15m on `/` and `/downloads`, 30m on `/docs`, `/community`, `/contributors`, `/privacy`). All 14 routes/assets build as static (`○`).
- **Fonts:** `Inter` and `JetBrains Mono` loaded via `next/font/google` with `display: "swap"`.
- **Design preserved:** Existing graphite (`#0E0F12`) / forged-orange (`#FF6A1A`) visual system, responsive layout, header/footer, and GSAP/Lenis motion preserved.

---

## 2. Pages Included in Sitemap (`src/app/sitemap.ts`)

| Route | Source File | Priority | Change Frequency | Last Modified Source |
| --- | --- | ---: | --- | --- |
| `/` | `src/app/page.tsx` | `1.0` | `weekly` | Actual file `mtime` |
| `/downloads` | `src/app/downloads/page.tsx` | `0.9` | `weekly` | Actual file `mtime` |
| `/docs` | `src/app/docs/page.tsx` | `0.8` | `weekly` | Actual file `mtime` |
| `/community` | `src/app/community/page.tsx` | `0.7` | `monthly` | Actual file `mtime` |
| `/contributors` | `src/app/contributors/page.tsx` | `0.6` | `monthly` | Actual file `mtime` |
| `/privacy` | `src/app/privacy/page.tsx` | `0.5` | `monthly` | Actual file `mtime` |

- Preview deployments (`VERCEL_ENV=preview`) return an empty sitemap.
- No fake `new Date()` timestamps are generated.

## 3. Pages Deliberately Excluded

- `/_not-found` / nonexistent routes (`noindex, nofollow`, genuine HTTP `404`).
- Preview deployments (`*.vercel.app` when `VERCEL_ENV=preview` — blocked via `X-Robots-Tag: noindex, nofollow`, `robots.txt Disallow: /`, and empty `sitemap.xml`).
- No private dashboards, auth-only routes, API routes, or duplicate trailing-slash variants exist.

---

## 4. Metadata & Canonical URL Implementation

- **Single source of truth:** `resolveCanonicalSiteUrl()` in `src/lib/site.ts` reading `process.env.NEXT_PUBLIC_SITE_URL` (HTTPS normalized, trailing slash stripped; refuses `localhost`, `127.0.0.1`, `*.vercel.app`, and `github.com` as production canonicals).
- **Trailing slash policy:** `trailingSlash: false` and `poweredByHeader: false` in `next.config.ts`.
- **Unique page titles & descriptions:**
  - `/` — `FORGE — Open-Source AI Developer Harness` (`173,110` bytes SSR HTML)
  - `/downloads` — `Downloads — FORGE` (`77,799` bytes SSR HTML)
  - `/docs` — `Documentation — FORGE` (`81,754` bytes SSR HTML)
  - `/community` — `Community & Contributing — FORGE` (`53,569` bytes SSR HTML)
  - `/contributors` — `Contributors — FORGE` (`54,579` bytes SSR HTML)
  - `/privacy` — `Privacy, Security & License — FORGE` (`53,426` bytes SSR HTML)
- **Open Graph & Twitter/X Cards:** All routes emit `og:title`, `og:description`, `og:url`, `og:image`, and `twitter:card` (`summary_large_image`).
- **Branded assets added:**
  - `src/app/opengraph-image.tsx` — dynamically generated `1200×630` PNG social preview card using FORGE graphite/orange branding.
  - `src/app/apple-icon.tsx` — `180×180` PNG Apple touch icon.
  - `src/app/icon.svg` — SVG favicon copied from `public/branding/forge-logo-icon.svg`.
  - `src/app/manifest.ts` — Web App Manifest (`/manifest.webmanifest`).
- **Not-found page:** `src/app/not-found.tsx` returns genuine HTTP `404` with `noindex, nofollow` and crawlable recovery links.

---

## 5. Google Search Console Verification

- Implemented via `getGoogleSiteVerificationToken()` in `src/lib/metadata.ts` reading `process.env.GOOGLE_SITE_VERIFICATION`.
- Injects `<meta name="google-site-verification" content="...">` into homepage `<head>` **only when** a real non-empty token is configured (refuses blank values, literal `"GOOGLE_SITE_VERIFICATION"`, `"your-*"`, or `"<*"`).
- Tested in a real production build with `GOOGLE_SITE_VERIFICATION=test-token-verify-123` → verified present in initial SSR HTML (`GSC_META_TEST_EXIT=0`).
- Clean rebuild performed afterward with the env var unset so no dummy token ships.
- `.env.example` added documenting `NEXT_PUBLIC_SITE_URL` and `GOOGLE_SITE_VERIFICATION`.
- Full owner checklist documented in [google-search-console-setup.md](google-search-console-setup.md).

---

## 6. `robots.txt` Implementation (`src/app/robots.ts`)

Production output:

```text
User-Agent: *
Allow: /

Sitemap: https://forge-harness.dev/sitemap.xml
```

When `VERCEL_ENV=preview`, emits `User-Agent: *` / `Disallow: /`.

---

## 7. Structured Data Validation (JSON-LD)

- Safely serialized via `serializeJsonLd()` (`<` escaped to `\u003c`).
- Homepage (`/`): valid `@context: "https://schema.org"` `@graph` containing `WebSite`, `Organization`, `SoftwareApplication` (real live version from GitHub Releases, MIT license, `Windows 10/11 (x64), Linux (x86_64)`), `FAQPage` (matching visible `FAQ_ITEMS`), and verified `Person` contributor entries.
- Removed invented `offers` (`price: "0"`) and speculative `foundingLocation`/`areaServed` claims from `SoftwareApplication`/`Organization`.
- Subpages (`/downloads`, `/docs`, `/community`, `/contributors`, `/privacy`): valid `BreadcrumbList` JSON-LD matching route hierarchy.

---

## 8. Actual Verification Results (`scripts/verify-seo.mjs`)

| Check | Result |
| --- | --- |
| `npm run lint` (`tsc --noEmit`) | **PASS** (`EXIT=0`) |
| `npm run build` (Next.js 16.5.3 Turbopack) | **PASS** (`14/14` static pages, `0` warnings, `0` errors) |
| `scripts/verify-seo.mjs` (clean prod build) | **PASS** (`0` failures, `0` warnings) |
| `scripts/verify-seo.mjs` (`GOOGLE_SITE_VERIFICATION` test build) | **PASS** (`0` failures, `0` warnings) |
| All 6 routes HTTP `200`, unique titles/descriptions, canonical, SSR `<h1>`, OG/Twitter, alt text, JSON-LD | **PASS** |
| `/robots.txt` | **PASS** (HTTP `200`, `Allow: /`, valid `Sitemap`) |
| `/sitemap.xml` | **PASS** (HTTP `200`, valid XML, 6 canonical URLs, real `mtime` dates) |
| `/opengraph-image`, `/apple-icon`, `/manifest.webmanifest`, `/llms.txt` | **PASS** (HTTP `200` with expected MIME types) |
| Nonexistent route (`/this-route-should-not-exist-404-check`) | **PASS** (genuine HTTP `404`) |

---

## 9. Not Run / Remaining Manual Actions

1. **Lighthouse / Core Web Vitals measurement:** Not executed here (no Chrome DevTools Lighthouse runner attached in this shell session). Run Lighthouse against the deployed production HTTPS URL.
2. **Sync to deployment branch:** The changes above were made in `C:\Users\ankur\OneDrive\Documents\projects\forge website` (non-git folder). Sync into `origin/website-deploy` (`product-website/` in `7H-ANKUR/forge`) and deploy when ready.
3. **Production custom domain & Vercel SSO:** Configure `NEXT_PUBLIC_SITE_URL` to the real HTTPS production domain, disable Vercel SSO deployment protection on production, verify ownership in Google Search Console (Option A DNS TXT recommended, or Option B `GOOGLE_SITE_VERIFICATION`), submit `sitemap.xml`, and request indexing.
4. **Indexing confirmation:** Google has **not** indexed FORGE yet — verify actual indexing in Google Search Console after deployment.
