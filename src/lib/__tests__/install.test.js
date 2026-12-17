import { describe, it, expect } from 'vitest';
import { installPlatform } from '../install.js';
import { serviceWorkerUrl } from '../push.js';
import { BRANDS } from '../../brand/brands.js';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
  iphoneGmail: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/350.0 Mobile/15E148 Safari/604.1',
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
};

describe('installPlatform', () => {
  it('an installed app needs no steps', () => {
    expect(installPlatform({ ua: UA.android, standalone: true })).toBe('installed');
  });
  it('iPhone Safari and iPhone Chrome both use Share → Add to Home Screen', () => {
    expect(installPlatform({ ua: UA.iphone })).toBe('ios');
    expect(installPlatform({ ua: UA.iphoneChrome })).toBe('ios');
  });
  it('a link opened inside the Gmail app says to open it in Safari first', () => {
    expect(installPlatform({ ua: UA.iphoneGmail })).toBe('ios-inapp');
  });
  it('an iPad that reports itself as a Mac is still an iPad', () => {
    expect(installPlatform({ ua: UA.ipadDesktop, platform: 'MacIntel', maxTouchPoints: 5 })).toBe('ios');
    expect(installPlatform({ ua: UA.ipadDesktop, platform: 'MacIntel', maxTouchPoints: 0 })).toBe('desktop');
  });
  it('Android and computers', () => {
    expect(installPlatform({ ua: UA.android })).toBe('android');
    expect(installPlatform({ ua: UA.windows })).toBe('desktop');
    expect(installPlatform({})).toBe('other');
  });
});

describe('serviceWorkerUrl', () => {
  it('round24 keeps the plain worker URL', () => {
    expect(serviceWorkerUrl(BRANDS.round24)).toBe('/sw.js');
    expect(serviceWorkerUrl(null)).toBe('/sw.js');
  });
  it('a white-label build tells the worker its brand and name', () => {
    const u = new URL(serviceWorkerUrl(BRANDS.evolution24), 'https://x.test');
    expect(u.pathname).toBe('/sw.js');
    expect(u.searchParams.get('brand')).toBe('evolution24');
    expect(u.searchParams.get('name')).toBe('E24 Field');
  });
});
