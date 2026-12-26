# FormPrep Tools — Static Utility Website

A zero-backend, browser-only website for preparing passport photos, signatures, and multi-page document PDFs to strict application portal KB limits.

## Included Pages & Features
- `index.html` — Exact KB Photo & Signature Resizer (presets, binary quality search, framing modes, optional Name & Date strip, guide + FAQ).
- `photo-sheet.html` — Printable 4x6, 5x7 & A4 Passport Photo Sheet Maker (300 DPI, cut borders, JPG + PDF export).
- `pdf-tools.html` — PDF Tools Directory Hub linking all browser PDF tools.
- `merge-pdf.html` — Merge multiple PDFs in custom order with optional per-file page ranges.
- `split-pdf.html` — Extract page ranges, delete/reorder pages, rotate pages 90°, or split every page into a ZIP.
- `compress-pdf.html` — Shrink scanned PDFs to target KB limits while preserving vector text.
- `image-to-pdf.html` — Multi-image to Target-KB PDF Converter (pure JS PDF builder, page reordering, A4 auto-orientation, guide + FAQ).
- `pdf-to-jpg.html` — Extract embedded JPG/PNG images from scanned PDFs (individual or ZIP download).
- `watermark-pdf.html` — Stamp diagonal text watermarks and footer page numbers onto PDFs.
- `guides.html` plus 10 in-depth reference guides (`guide-*.html`) covering photo rules, DPI math, PDF shrinking, upload error fixes, resume optimization, KYC watermarking, and client-side privacy.
- Futuristic glassmorphic UI with 1-tap preset chips, 3-step visual flows, and Light/Dark theme toggle (`assets/styles.css`, `assets/site.js`).
- `about.html`, `contact.html`, `privacy-policy.html`, `terms.html` — Standard trust & legal pages.
- `robots.txt`, `sitemap.xml`, & `ads.txt` — Search indexing and AdSense authorization files.

## Preview Locally
Run a simple static server from this folder:
```bash
python -m http.server 8080
```
Then open `http://localhost:8080`.

## Deploying `https://fomrprep.xyz` & Applying for AdSense
1. **Configured domain & contact email:**
   - `robots.txt`, `sitemap.xml`, and canonical `<link>` tags are configured for `https://fomrprep.xyz`.
   - `contact.html` is configured with `softcodedev247@gmail.com`.
2. **Deploy for free:**
   - Upload this entire folder to **Cloudflare Pages** (Direct Upload) or **Netlify** (Drop).
3. **Connect `fomrprep.xyz`:**
   - Add `fomrprep.xyz` (and `www.fomrprep.xyz`) under Custom Domains in Cloudflare Pages / Netlify and update your domain nameservers or DNS records at your registrar.
4. **Index in Google Search Console:**
   - Verify `fomrprep.xyz` in Google Search Console and submit `https://fomrprep.xyz/sitemap.xml`.
5. **AdSense integration:**
   - `ads.txt` and `<meta name="google-adsense-account">` / `adsbygoogle.js` (`ca-pub-1685735363455634`) are included across all pages for site verification and Auto ads once approved.
