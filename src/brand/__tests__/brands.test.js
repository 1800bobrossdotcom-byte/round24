import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { BRANDS, pickBrandId, brandTabs, brandManifest } from '../brands.js';
import { brandHtml } from '../../../vite.brand.js';

const TABS = ['dash', 'today', 'pur', 'reconcile', 'field', 'timesheet', 'wo', 'leasing', 'pl', 'chat', 'settings']
  .map((id) => ({ id, label: id.toUpperCase() }));

describe('pickBrandId', () => {
  it('build-time brand wins over everything', () => {
    expect(pickBrandId({ envBrand: 'evolution24', hostname: 'round24.app', queryBrand: 'round24' })).toBe('evolution24');
  });
  it('then the hostname', () => {
    expect(pickBrandId({ hostname: 'field.evolution24.net' })).toBe('evolution24');
    expect(pickBrandId({ hostname: 'FIELD.EVOLUTION24.NET' })).toBe('evolution24');
    expect(pickBrandId({ hostname: 'round24.app', queryBrand: 'evolution24' })).toBe('round24');
  });
  it('then ?brand= and the remembered preview, else round24', () => {
    expect(pickBrandId({ hostname: 'localhost', queryBrand: 'evolution24' })).toBe('evolution24');
    expect(pickBrandId({ hostname: 'localhost', storedBrand: 'evolution24' })).toBe('evolution24');
    expect(pickBrandId({ hostname: 'localhost' })).toBe('round24');
  });
  it('ignores unknown ids, including inherited object keys', () => {
    expect(pickBrandId({ envBrand: 'acme', queryBrand: 'constructor' })).toBe('round24');
    expect(pickBrandId({ queryBrand: '__proto__' })).toBe('round24');
  });
});

describe('brandTabs', () => {
  const e24 = BRANDS.evolution24;
  it('round24 keeps every tab as is', () => {
    expect(brandTabs(BRANDS.round24, TABS)).toBe(TABS);
  });
  it('the field brand drops what it does not include (leasing, P&L)', () => {
    const ids = brandTabs(e24, TABS).map((t) => t.id);
    expect(ids).not.toContain('leasing');
    expect(ids).not.toContain('pl');
    expect(ids).toContain('reconcile');
  });
  it('crew see receipts, timer, timesheet, orders first, relabelled', () => {
    const out = brandTabs(e24, TABS, { crew: true });
    expect(out.slice(0, 4).map((t) => t.id)).toEqual(['pur', 'field', 'timesheet', 'wo']);
    expect(out[0].label).toBe('Receipts');
    expect(out[1].label).toBe('Timer');
  });
  it('the office leads with Reconcile', () => {
    expect(brandTabs(e24, TABS)[0].id).toBe('reconcile');
  });
  it('only ever narrows: it cannot add a tab the role was not given', () => {
    const crewTabs = TABS.filter((t) => ['pur', 'field', 'wo'].includes(t.id));
    expect(brandTabs(e24, crewTabs, { crew: true }).map((t) => t.id)).toEqual(['pur', 'field', 'wo']);
  });
  it('falls back to settings rather than an empty menu', () => {
    expect(brandTabs(e24, [{ id: 'leasing' }, { id: 'settings' }]).map((t) => t.id)).toEqual(['settings']);
  });
});

describe('brandManifest + the baked HTML', () => {
  it('round24 has no brand manifest (it ships public/manifest.webmanifest)', () => {
    expect(brandManifest(BRANDS.round24)).toBeNull();
  });
  it('evolution24 installs under its own name and icons', () => {
    const m = brandManifest(BRANDS.evolution24);
    expect(m.name).toBe('Evolution24 Field');
    expect(m.short_name).toBe('E24 Field');
    expect(m.icons.every((i) => i.src.startsWith('/brands/evolution24/'))).toBe(true);
  });
  it('evolution24 has an Android adaptive icon and home-screen shortcuts', () => {
    const m = brandManifest(BRANDS.evolution24);
    expect(m.icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true);
    expect(m.icons.filter((i) => i.purpose === 'any').map((i) => i.sizes)).toEqual(['192x192', '512x512']);
    expect(m.shortcuts.map((x) => x.url)).toEqual(['/#pur', '/#field', '/#timesheet']);
    expect(m.display).toBe('standalone');
  });
  it('evolution24 signs in with Google on its own domain', () => {
    expect(BRANDS.evolution24.signIn).toMatchObject({ google: true, domain: 'evolution24.net' });
    expect(BRANDS.round24.signIn).toBeUndefined();
  });
  it('rewrites title, icons, install name and manifest in index.html', () => {
    const html = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8');
    expect(brandHtml(html, BRANDS.round24)).toBe(html);
    const out = brandHtml(html, BRANDS.evolution24);
    expect(out).toContain('<title>Evolution24 Field');
    expect(out).toContain('data-brand="evolution24"');
    expect(out).toContain('href="/brands/evolution24/manifest.webmanifest"');
    expect(out).toContain('content="E24 Field"');
    expect(out).not.toMatch(/Round24/);
    expect(out).not.toContain('fonts.googleapis.com');
  });
  it('every brand asset it points at exists in public/', () => {
    const b = BRANDS.evolution24;
    const paths = [b.logo.light, b.logo.dark, b.mark, ...Object.values(b.icons), ...b.fonts.map((f) => f.src)];
    for (const p of paths) expect(() => readFileSync(new URL(`../../../public${p}`, import.meta.url))).not.toThrow();
  });
});
