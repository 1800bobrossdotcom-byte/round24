// ============================================================
// Install the web app to the home screen / desktop.
//
// Chrome, Edge and Samsung Internet fire `beforeinstallprompt` when the app
// can be installed; we keep that event and fire it from our own button.
// Safari (iPhone/iPad) has no such event: the person taps Share → Add to Home
// Screen, so we show those steps instead. Once installed the app runs in its
// own window (display-mode: standalone) and all of this hides itself.
// ============================================================
import { useEffect, useState } from 'react';

// pure: what kind of device/browser this is, for the install steps
export function installPlatform({ ua = '', platform = '', maxTouchPoints = 0, standalone = false } = {}) {
  if (standalone) return 'installed';
  const ios = /iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  if (ios) {
    // apps' built-in browsers (Gmail, Facebook, Instagram…) can't install anything
    if (/GSA\/|FBAN|FBAV|Instagram|LinkedInApp|Line\//.test(ua)) return 'ios-inapp';
    return 'ios';
  }
  if (/Android/.test(ua)) return 'android';
  if (/Windows|Macintosh|Linux|CrOS/.test(ua)) return 'desktop';
  return 'other';
}

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  return navigator.standalone === true
    || (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
}

export function currentPlatform() {
  if (typeof navigator === 'undefined') return 'other';
  return installPlatform({ ua: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints, standalone: isStandalone() });
}

// the browser's install offer, kept from page load (it fires once, early)
let deferred = null;
let installed = false;
const subs = new Set();
const emit = () => subs.forEach((fn) => fn());

export function listenForInstall() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; emit(); });
  window.addEventListener('appinstalled', () => { deferred = null; installed = true; emit(); });
}

export async function promptInstall() {
  if (!deferred) return 'unavailable';
  const e = deferred;
  deferred = null;          // an install offer can only be used once
  emit();
  try {
    await e.prompt();
    const choice = await e.userChoice;
    if (choice?.outcome === 'accepted') { installed = true; emit(); }
    return choice?.outcome || 'dismissed';
  } catch { return 'unavailable'; }
}

// { platform, canPrompt, installed, install() }
export function useInstall() {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    subs.add(fn);
    return () => { subs.delete(fn); };
  }, []);
  const platform = installed ? 'installed' : currentPlatform();
  return { platform, canPrompt: !!deferred, installed: platform === 'installed', install: promptInstall };
}
