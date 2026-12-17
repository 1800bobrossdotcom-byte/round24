// Bakes a white-label brand into the build: when VITE_BRAND names one (see
// src/brand/brands.js), index.html gets that brand's title, theme colour,
// icons and install name, and a manifest of its own is emitted — so "Add to
// Home Screen" installs Evolution24 Field, not Round24. The app also applies
// the brand at run time (colours, logo, menu); this is the part the browser
// reads before any JavaScript runs.
import { BRANDS, brandManifest } from './src/brand/brands.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function brandHtml(html, brand) {
  if (!brand?.whiteLabel) return html;
  const manifestPath = `/brands/${brand.id}/manifest.webmanifest`;
  let out = html
    .replace(/<html lang="en" data-theme="[^"]*">/, `<html lang="en" data-theme="${esc(brand.defaultTheme || 'light')}" data-brand="${esc(brand.id)}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(brand.title || brand.appName)}</title>`)
    .replace(/<meta name="theme-color" content="[^"]*" media="\(prefers-color-scheme: light\)" \/>/, `<meta name="theme-color" content="${esc(brand.themeColor.light)}" media="(prefers-color-scheme: light)" />`)
    .replace(/<meta name="theme-color" content="[^"]*" media="\(prefers-color-scheme: dark\)" \/>/, `<meta name="theme-color" content="${esc(brand.themeColor.dark)}" media="(prefers-color-scheme: dark)" />`)
    .replace(/\s*<link rel="icon"[^>]*>/g, '')
    .replace(/<link rel="apple-touch-icon"[^>]*>/, `<link rel="icon" href="${esc(brand.icons.favicon)}" type="image/svg+xml" />\n    <link rel="apple-touch-icon" href="${esc(brand.icons.apple)}" />`)
    .replace(/<link rel="manifest"[^>]*>/, `<link rel="manifest" href="${manifestPath}" data-brand="${esc(brand.id)}" />`)
    .replace(/<meta name="apple-mobile-web-app-title" content="[^"]*" \/>/, `<meta name="apple-mobile-web-app-title" content="${esc(brand.shortName)}" />`);
  if (brand.description) {
    out = out.replace('</title>', `</title>\n    <meta name="description" content="${esc(brand.description)}" />`);
  }
  // a brand with its own (self-hosted) type doesn't need Round24's Google Fonts
  if (brand.fonts?.length) {
    out = out.replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.[^>]*>/g, '')
      .replace(/\s*<link href="https:\/\/fonts\.googleapis\.com[^>]*>/g, '');
    const first = brand.fonts[0]?.src;
    if (first) out = out.replace('</head>', `  <link rel="preload" href="${esc(first)}" as="font" type="font/woff2" crossorigin />\n  </head>`);
  }
  return out;
}

export default function brandPlugin(brandId) {
  const brand = brandId ? BRANDS[brandId] : null;
  if (brandId && !brand) throw new Error(`VITE_BRAND="${brandId}" is not a brand in src/brand/brands.js (have: ${Object.keys(BRANDS).join(', ')})`);
  const manifest = brand ? brandManifest(brand) : null;
  const file = brand ? `brands/${brand.id}/manifest.webmanifest` : null;
  return {
    name: 'round24-brand',
    transformIndexHtml(html) { return brandHtml(html, brand); },
    configureServer(server) {
      if (!manifest) return;
      server.middlewares.use(`/${file}`, (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(JSON.stringify(manifest, null, 2));
      });
    },
    generateBundle() {
      if (manifest) this.emitFile({ type: 'asset', fileName: file, source: JSON.stringify(manifest, null, 2) });
    },
  };
}
