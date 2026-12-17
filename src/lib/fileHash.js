// SHA-256 of a file, hex. The same photo or PDF sent in twice has the same
// hash, which is how a duplicate receipt is caught for certain (the vendor +
// amount + date check catches a second photo of the same paper).
export async function fileSha256(file) {
  if (!file || !globalThis.crypto?.subtle) return null;
  try {
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}
