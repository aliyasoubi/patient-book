import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

import { toLatinDigits } from '../../domain/services/persian-text';

/**
 * Time-based one-time codes (RFC 6238), the six digits an authenticator app
 * on the administrator's phone shows: HMAC-SHA1, a new code every 30 seconds.
 * These are the defaults every authenticator app assumes, so the QR code
 * needs to carry nothing but the secret.
 */
const STEP_SECONDS = 30;
const DIGITS = 6;
/** One step either side of now, for a phone clock a little off. */
const DRIFT_STEPS = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.toUpperCase().replace(/[\s=]/g, '')) {
    const index = BASE32.indexOf(ch);
    if (index < 0) throw new Error('Not base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new secret: 160 random bits, the size RFC 4226 recommends. */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** Which 30-second step a moment falls in. */
export function totpStep(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 1000 / STEP_SECONDS);
}

/** The code for one step (RFC 4226's HOTP, counted in time steps). */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secret))
    .update(counter)
    .digest();
  const offset = hmac[hmac.length - 1] & 15;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * What was typed, as the six ASCII digits a code is, or as a recovery code
 * without its dash. Persian digits and stray spaces are what a phone
 * keyboard set to Persian gives.
 */
export function normalizeCode(typed: string): string {
  return toLatinDigits(typed).replace(/[\s-]/g, '').toLowerCase();
}

export function looksLikeTotp(code: string): boolean {
  return new RegExp(`^\\d{${DIGITS}}$`).test(code);
}

/**
 * The step a code was made for, if it is the code for now or for one step
 * either side; otherwise null. The caller refuses a step already used, so
 * one code signs in once.
 */
export function matchTotp(
  secret: string,
  code: string,
  nowMs: number = Date.now(),
): number | null {
  if (!looksLikeTotp(code)) return null;
  const now = totpStep(nowMs);
  for (let step = now - DRIFT_STEPS; step <= now + DRIFT_STEPS; step++) {
    if (totpCode(secret, step) === code) return step;
  }
  return null;
}

/** What the QR code holds: the authenticator app reads the account from it. */
export function otpauthUrl(
  secret: string,
  account: string,
  issuer: string,
): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const query = new URLSearchParams({ secret, issuer });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/** No 0/o, 1/l/i: these are read off paper and typed by hand. */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const RECOVERY_CODE_COUNT = 8;

/**
 * One-time codes for the day the phone is lost, shown once at setup. Each is
 * 50 random bits, as `xxxxx-xxxxx`.
 */
export function newRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    let code = '';
    for (let i = 0; i < 10; i++) {
      code += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
    }
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
}

/**
 * How a recovery code is kept. Plain SHA-256 is enough: the codes are random
 * and long, so there is no dictionary to try, unlike a password.
 */
export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeCode(code)).digest('hex');
}
