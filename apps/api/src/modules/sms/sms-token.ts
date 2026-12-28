import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

/**
 * The provider's token spends the clinic's credit, so it is kept encrypted:
 * a copy of the database — every nightly backup is one — is not enough to
 * send with it. The key comes from the server's own secret; if that is ever
 * changed the token no longer opens, and is asked for again.
 */
const key = (secret: string): Buffer =>
  Buffer.from(hkdfSync('sha256', secret, '', 'dentixo sms token', 32));

export function sealToken(token: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  const text = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64');
}

export function openToken(
  sealed: string | null,
  secret: string,
): string | null {
  if (!sealed) return null;
  try {
    const raw = Buffer.from(sealed, 'base64');
    const opener = createDecipheriv(
      'aes-256-gcm',
      key(secret),
      raw.subarray(0, 12),
    );
    opener.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([
      opener.update(raw.subarray(28)),
      opener.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}
