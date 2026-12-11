import { describe, expect, it } from '@jest/globals';

import {
  base32Decode,
  base32Encode,
  hashRecoveryCode,
  matchTotp,
  newRecoveryCodes,
  newTotpSecret,
  normalizeCode,
  otpauthUrl,
  totpCode,
  totpStep,
} from './totp';

// RFC 6238, appendix B: the SHA-1 seed "12345678901234567890", whose 8-digit
// codes end in these six digits.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const RFC_VECTORS: [number, string][] = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
];

describe('totp', () => {
  it('encodes base32 as authenticator apps expect', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
    expect(base32Decode('gezd gnbv')).toEqual(base32Decode('GEZDGNBV'));
  });

  it.each(RFC_VECTORS)('gives the RFC 6238 code at %i s', (seconds, code) => {
    expect(totpCode(RFC_SECRET, totpStep(seconds * 1000))).toBe(code);
  });

  it('accepts the code for now and one step either side, and says which', () => {
    const now = 1_800_000_000_000;
    const step = totpStep(now);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now)).toBe(step);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now)).toBe(
      step - 1,
    );
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now)).toBe(
      step + 1,
    );
    expect(
      matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), now),
    ).toBeNull();
    expect(matchTotp(RFC_SECRET, '12345', now)).toBeNull();
  });

  it('reads a code typed with Persian digits and spaces', () => {
    expect(normalizeCode('۲۸۷ ۰۸۲')).toBe('287082');
    expect(normalizeCode('ABCDE-fghjk')).toBe('abcdefghjk');
  });

  it('makes 160-bit secrets', () => {
    const secret = newTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(secret)).toHaveLength(20);
    expect(newTotpSecret()).not.toBe(secret);
  });

  it('makes distinct recovery codes, and matches one however it is typed', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const code of codes) expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect(hashRecoveryCode(codes[0].toUpperCase().replace('-', ' '))).toBe(
      hashRecoveryCode(codes[0]),
    );
  });

  it('labels the account in the QR code', () => {
    expect(otpauthUrl('ABC', 'admin', 'Dentixo')).toBe(
      'otpauth://totp/Dentixo%3Aadmin?secret=ABC&issuer=Dentixo',
    );
  });
});
