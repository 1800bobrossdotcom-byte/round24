// The original receipt, on demand: open it in a tab or download it with a
// readable name (2026-12-03_Home-Depot_77.88.jpg). Bundled sample receipts
// are plain URLs; uploaded ones live in the private `receipts` bucket and are
// reached through a short-lived signed link, never a public one.
import { signedFileUrl } from './backend/supabase.js';

export function receiptFileName(p) {
  const ext = (String(p.receiptPath || '').match(/\.(\w{2,5})$/) || [])[1] || 'jpg';
  const v = String(p.vendor || 'receipt').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'receipt';
  return `${p.date || 'undated'}_${v}_${Number(p.amount || 0).toFixed(2)}.${ext}`;
}

// open (or download) the original receipt. Bundled sample receipts are plain
// URLs; uploaded ones live in the private bucket behind a 1-hour signed link.
export async function openReceipt(p, { download = false } = {}) {
  if (!p?.receiptPath) return false;
  if (/^(\/|https?:)/.test(p.receiptPath)) {
    if (download) { const a = document.createElement('a'); a.href = p.receiptPath; a.download = receiptFileName(p); a.click(); }
    else window.open(p.receiptPath, '_blank', 'noopener');
    return true;
  }
  const url = await signedFileUrl('receipts', p.receiptPath, download ? { download: receiptFileName(p) } : {});
  if (download) { const a = document.createElement('a'); a.href = url; a.click(); }
  else window.open(url, '_blank', 'noopener');
  return true;
}
