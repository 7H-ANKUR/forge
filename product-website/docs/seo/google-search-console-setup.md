# Google Search Console Setup & Production Indexing Guide

This guide walks the FORGE website owner through verifying ownership and requesting indexing for the live production URL:

**`https://forge-product-website.vercel.app`**

> **Important:** Because `*.vercel.app` is a Vercel-owned subdomain, you **cannot** add DNS TXT records for a Domain property — use **Option B (URL-prefix HTML tag verification)** below for `https://forge-product-website.vercel.app`. Switch to **Option A (Domain property)** once you attach your own custom root domain.

---

## Prerequisite: Production Environment Variables

Configure these environment variables on Vercel → Project Settings → Environment Variables (**Production** scope only):

| Variable | Value | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | `https://forge-product-website.vercel.app` | Single canonical HTTPS origin (no trailing slash). Update if you later move to a custom domain. |
| `GOOGLE_SITE_VERIFICATION` | *(token from Google only)* | HTML meta-tag verification token injected into the homepage `<head>` for Option B. Leave blank if using Option A (DNS TXT on a custom domain). |

> **Preview deployments:** When `VERCEL_ENV=preview`, the site automatically emits `X-Robots-Tag: noindex, nofollow`, serves `Disallow: /` in `/robots.txt`, and empties `/sitemap.xml` so preview URLs do not compete with production in Search.
>
> **Important:** Disable Vercel Deployment Protection (SSO login) on the **production** custom domain — Googlebot cannot crawl SSO-gated pages (`302 -> vercel.com/sso-api` with `X-Robots-Tag: noindex`).

---

## Option A — Domain Property Verification (Recommended)

Covers all subdomains and protocols under your root domain.

1. Open [Google Search Console](https://search.google.com/search-console).
2. Click **Add property** → choose **Domain**.
3. Enter your root domain (e.g., `example.com`, without `https://` or `www`).
4. Copy the DNS `TXT` record Google provides (`google-site-verification=...`).
5. Add that `TXT` record in your DNS provider's dashboard for the root host (`@`).
6. Wait for DNS propagation, then click **Verify** in Google Search Console.
7. **Keep the TXT record in place** permanently so verification never lapses.

---

## Option B — URL-Prefix Property (HTML Meta Tag)

Use this if you do not have DNS access or want to verify only one exact HTTPS origin.

1. Open [Google Search Console](https://search.google.com/search-console).
2. Click **Add property** → choose **URL prefix**.
3. Enter the full canonical HTTPS URL: `https://forge-product-website.vercel.app/`.
4. Under **Other verification methods**, select **HTML tag**.
5. Copy **only the token value** inside `content="..."` (do **not** paste the whole `<meta>` tag).
6. Set `GOOGLE_SITE_VERIFICATION=<that exact token>` in Vercel **Production** environment variables.
7. Trigger a production redeploy so the token appears in the initial server-rendered `<head>`.
8. Verify with:
   ```bash
   node scripts/verify-seo.mjs --url https://forge-product-website.vercel.app --expect-canonical https://forge-product-website.vercel.app --expect-verification <TOKEN>
   ```
9. Click **Verify** in Google Search Console and keep the env var set across future deployments.

---

## Post-Verification: Submit Sitemap & Request Indexing

1. In Google Search Console, open **Sitemaps**.
2. Enter `sitemap.xml` and click **Submit**.
3. Confirm status updates to **Success** with **6 discovered URLs**:
   - `/`
   - `/downloads`
   - `/docs`
   - `/community`
   - `/contributors`
   - `/privacy`
4. Open **URL Inspection** and inspect `https://YOUR_DOMAIN/`.
5. Run **Test Live URL** to confirm Googlebot sees HTTP `200`, valid canonical URL, indexable meta tags, and rendered content.
6. Click **Request Indexing**.
7. Repeat URL Inspection for `/downloads` and `/docs`.
8. Monitor **Pages** (indexing coverage), **Sitemaps**, **Enhancements**, and **Core Web Vitals** over the following days/weeks.

---

## Automated Production Checks

Run the included verifier against your live production URL:

```bash
curl -sI https://forge-product-website.vercel.app/
curl -sI https://forge-product-website.vercel.app/robots.txt
curl -sI https://forge-product-website.vercel.app/sitemap.xml
node scripts/verify-seo.mjs --url https://forge-product-website.vercel.app --expect-canonical https://forge-product-website.vercel.app
```

No tool or configuration can guarantee Google rankings or immediate indexing — Google schedules crawling and indexing independently after ownership verification and sitemap submission.
