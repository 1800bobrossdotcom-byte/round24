// "Install the app": a button where the browser offers it (Android, Chrome and
// Edge on a computer), the Share → Add to Home Screen steps on iPhone/iPad, and
// nothing once the app is installed. Used on the login, in Settings, and on the
// public /install page that the office can text to the team.
import { useState } from 'react';
import { BRAND } from '../brand/index.js';
import { useInstall } from '../lib/install.js';
import { BrandLockup, IcCheck, IcUpload, IcCopy } from './ui.jsx';

const appName = () => BRAND.appName || 'Round24';

// the iOS Share glyph (a box with an arrow out of the top)
function ShareGlyph() {
  return <IcUpload width={14} height={14} style={{ verticalAlign: '-2px' }} aria-label="Share" />;
}

function Steps({ platform }) {
  if (platform === 'ios-inapp') {
    return (
      <ol className="install-steps">
        <li>This screen is inside another app. Tap <b>⋯</b> or the compass and choose <b>Open in Safari</b>.</li>
        <li>In Safari, tap <b>Share</b> <ShareGlyph />, then <b>Add to Home Screen</b>.</li>
      </ol>
    );
  }
  if (platform === 'ios') {
    return (
      <ol className="install-steps">
        <li>Tap <b>Share</b> <ShareGlyph /> at the bottom of Safari (top right on iPad).</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
        <li>Tap <b>Add</b>. Open {appName()} from its icon from now on.</li>
      </ol>
    );
  }
  if (platform === 'android') {
    return (
      <ol className="install-steps">
        <li>Tap the browser menu <b aria-label="menu">⋮</b> (top right in Chrome).</li>
        <li>Tap <b>Install app</b> or <b>Add to Home screen</b>, then <b>Install</b>.</li>
      </ol>
    );
  }
  return (
    <ol className="install-steps">
      <li>In Chrome or Edge, click the install icon at the right of the address bar, or open the menu and choose <b>Install {appName()}</b>.</li>
      <li>On a Mac with Safari: <b>File → Add to Dock</b>.</li>
    </ol>
  );
}

// compact: a one-line offer for the login screen; full: a card with steps
export function InstallApp({ compact = false }) {
  const { platform, canPrompt, installed, install } = useInstall();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState(null);
  if (installed) {
    return compact ? null : (
      <p className="note" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
        <IcCheck width={14} height={14} /> {appName()} is installed on this device.
      </p>
    );
  }
  const go = async () => { const r = await install(); setResult(r); if (r === 'unavailable') setOpen(true); };

  if (compact) {
    return (
      <div className="install-offer">
        {canPrompt
          ? <button type="button" className="btn ghost" onClick={go}>Install the app</button>
          : <button type="button" className="btn ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>Install the app on this {platform === 'desktop' ? 'computer' : 'phone'}</button>}
        {open && !canPrompt && <Steps platform={platform} />}
      </div>
    );
  }

  return (
    <div>
      <p className="note" style={{ marginTop: 0 }}>
        Put {appName()} on your home screen: it opens full screen like any app, starts without signal, and can send you job alerts.
      </p>
      {canPrompt && <button type="button" className="btn grad" onClick={go}>Install {appName()}</button>}
      {result === 'dismissed' && <p className="note">No problem. The steps below work any time.</p>}
      {(!canPrompt || result) && <Steps platform={platform} />}
    </div>
  );
}

// field.evolution24.net/install: open on a phone, no sign-in needed
export function InstallPage() {
  const [copied, setCopied] = useState(false);
  const link = typeof window !== 'undefined' ? `${window.location.origin}/install` : '/install';
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard */ } };
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ width: '100%', maxWidth: 420 }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}><BrandLockup /></div>
        <h1 style={{ textAlign: 'center', fontSize: 22, margin: '10px 0 4px' }}>Get {appName()}</h1>
        <p style={{ textAlign: 'center', color: 'var(--text-dim)', fontSize: 13.5, margin: '0 0 18px' }}>{BRAND.tagline || ''}</p>
        <div className="card">
          <InstallApp />
        </div>
        <div className="card" style={{ marginTop: 'var(--gap)' }}>
          <span className="field-label">Then sign in</span>
          <p className="note" style={{ marginTop: 4 }}>
            {BRAND.signIn?.google && BRAND.signIn?.domain
              ? <>Open the app and tap <b>Continue with Google</b> with your <b>@{BRAND.signIn.domain}</b> account. You’re in the first time, no invite needed.</>
              : <>Open the app and sign in with the account your office invited.</>}
          </p>
          <a className="btn ghost" href="/" style={{ marginTop: 6, display: 'inline-flex', textDecoration: 'none' }}>Open {appName()}</a>
        </div>
        <p className="note" style={{ textAlign: 'center', marginTop: 16 }}>
          On a computer? Open <b>{link.replace(/^https?:\/\//, '')}</b> on your phone.{' '}
          <a onClick={copy} style={{ cursor: 'pointer', color: 'var(--info)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <IcCopy width={12} height={12} /> {copied ? 'Copied' : 'Copy link'}
          </a>
        </p>
      </div>
    </div>
  );
}
