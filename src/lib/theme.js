// Light / dark theme, persisted. Applied to <html data-theme> so the CSS token
// overrides in tokens.css take effect without a React re-render.
import { BRAND } from '../brand/index.js';

// each brand keeps its own light/dark choice on a device (a white-label app
// installed beside Round24 must not flip it)
const KEY = BRAND.whiteLabel ? `caliper_theme_${BRAND.id}` : 'caliper_theme';
const ink = (v) => BRAND.themeColor?.[v] || (v === 'light' ? '#f2f2f2' : '#050505');

const norm = (t) => (t === 'dark' ? 'dark' : 'light'); // any garbage/legacy value → light, never an invalid attr

export function applyTheme(t) {
  const v = norm(t);
  document.documentElement.setAttribute('data-theme', v);
  try { localStorage.setItem(KEY, v); } catch { /* ignore */ }
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', ink(v)));
  window.dispatchEvent(new Event('r24-theme'));   // charts re-read their ink
}

export function initTheme() {
  // the brand's default (Round24: night mode); a saved choice overrides it
  let t = BRAND.defaultTheme || 'dark';
  try { t = localStorage.getItem(KEY) || t; } catch { /* ignore */ }
  const v = norm(t);
  document.documentElement.setAttribute('data-theme', v);
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', ink(v)));
}

export function getTheme() {
  return document.documentElement.getAttribute('data-theme') || BRAND.defaultTheme || 'dark';
}
