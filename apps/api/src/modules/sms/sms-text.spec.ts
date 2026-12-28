import { describe, expect, it } from '@jest/globals';

import { fillText, hasUnknownField, namesVisit } from './sms-text';
import { openToken, sealToken } from './sms-token';

describe('message text', () => {
  it('fills in every field, wherever and however often it stands', () => {
    expect(
      fillText('{نام}، {روز} ساعت {ساعت}. {نام} — {مطب} {تلفن}', {
        name: 'سارا',
        day: 'شنبه ۵ دی',
        time: '۱۰:۳۰',
        clinic: 'مطب',
        phone: '۰۲۱',
      }),
    ).toBe('سارا، شنبه ۵ دی ساعت ۱۰:۳۰. سارا — مطب ۰۲۱');
  });

  it('takes a name as it is written, whatever is in it', () => {
    expect(fillText('{نام}', { name: '$& {روز}' })).toContain('$&');
  });

  it('leaves a field open that has nothing to put in it', () => {
    expect(fillText('{نام} — {مطب}', { name: 'سارا', clinic: '' })).toBe(
      'سارا — {مطب}',
    );
  });

  it('spots a field nothing fills in', () => {
    expect(hasUnknownField('{نام} عزیز')).toBe(false);
    expect(hasUnknownField('{اسم} عزیز')).toBe(true);
    expect(hasUnknownField('{نام عزیز')).toBe(true);
  });

  it('knows a text that is about a visit', () => {
    expect(namesVisit('{نام}: {ساعت}')).toBe(true);
    expect(namesVisit('{نام}')).toBe(false);
  });
});

describe('provider token', () => {
  it('opens only with the server’s own secret, and only as it was sealed', () => {
    const sealed = sealToken('abc-123', 'server');
    expect(sealed).not.toContain('abc-123');
    expect(openToken(sealed, 'server')).toBe('abc-123');
    expect(openToken(sealed, 'another')).toBeNull();
    expect(openToken(`${sealed.slice(0, -4)}AAAA`, 'server')).toBeNull();
    expect(openToken(null, 'server')).toBeNull();
  });
});
