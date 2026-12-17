// The brand this app runs as, resolved once at startup (see brands.js), and
// applyBrand(), which puts its colours, type, title and icons on the page
// before React renders — so the first paint is already the right brand.
import { BRANDS, pickBrandId } from './brands.js';

const STORE_KEY = 'r24_brand_preview';

function resolve() {
  let queryBrand = null, storedBrand = null, hostname = '';
  try {
    hostname = window.location.hostname;
    queryBrand = new URLSearchParams(window.location.search).get('brand');
    if (queryBrand === 'round24' || queryBrand === 'none') localStorage.removeItem(STORE_KEY);
    else if (queryBrand && BRANDS[queryBrand]) localStorage.setItem(STORE_KEY, queryBrand);
    storedBrand = localStorage.getItem(STORE_KEY);
  } catch { /* no window/storage: tests, SSR */ }
  const envBrand = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_BRAND) || null;
  return BRANDS[pickBrandId({ envBrand, hostname, queryBrand, storedBrand })];
}

export const BRAND = resolve();
export const isWhiteLabel = !!BRAND.whiteLabel;

// the logo for the current light/dark theme
export const brandLogo = (theme) => (BRAND.logo ? BRAND.logo[theme === 'light' ? 'light' : 'dark'] || BRAND.logo.light : null);

const decl = (vars) => Object.entries(vars || {}).map(([k, v]) => `${k}:${v};`).join('');

export function applyBrand(doc = document) {
  const root = doc.documentElement;
  root.setAttribute('data-brand', BRAND.id);
  if (!BRAND.whiteLabel) return;
  const sel = `:root[data-brand="${BRAND.id}"]`;
  const t = BRAND.tokens || {};
  const css = [
    ...(BRAND.fonts || []).map((f) => `@font-face{font-family:'${f.family}';font-style:normal;font-weight:${f.weight};font-display:swap;src:url('${f.src}') format('woff2');unicode-range:${f.range};}`),
    `${sel}{${decl(t.common)}${decl(t.dark)}}`,
    `${sel}[data-theme="light"]{${decl(t.light)}}`,
    ...(BRAND.plainSurface ? [`${sel} body{background-image:none;}`, `${sel} body::after{display:none;}`] : []),
    // the brand's wordmark is an image: give it room in the headers
    `${sel} .ol-img{max-width:180px;object-fit:contain;}`,
    `${sel} .brand-img{display:block;height:46px;width:auto;max-width:240px;object-fit:contain;}`,
    `${sel} img.mark{width:1.2em;height:1.2em;object-fit:contain;vertical-align:-0.2em;}`,
  ].join('\n');
  let style = doc.getElementById('brand-style');
  if (!style) { style = doc.createElement('style'); style.id = 'brand-style'; doc.head.appendChild(style); }
  style.textContent = css;

  // title and icons: baked into index.html (with the manifest) by the build
  // when VITE_BRAND is set; set here too so a hostname- or ?brand=-resolved
  // brand at least looks right in the tab. Install name/icon need VITE_BRAND.
  doc.title = BRAND.title || BRAND.appName;
  const link = (rel, href, extra = {}) => {
    if (!href) return;
    doc.querySelectorAll(`link[rel="${rel}"]`).forEach((n) => n.remove());
    const n = doc.createElement('link');
    n.rel = rel; n.href = href;
    Object.entries(extra).forEach(([k, v]) => n.setAttribute(k, v));
    doc.head.appendChild(n);
  };
  link('icon', BRAND.icons?.favicon, { type: 'image/svg+xml' });
  link('apple-touch-icon', BRAND.icons?.apple);
  const appTitle = doc.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appTitle) appTitle.setAttribute('content', BRAND.shortName);
}
