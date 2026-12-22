import { describe, expect, it } from '@jest/globals';

import { clockMinutes, endsByMidnight, formatClock } from './appointment-time';

describe('appointment clock', () => {
  it('reads an hour as the clinic writes it, and as Postgres returns it', () => {
    expect(clockMinutes('09:30')).toBe(570);
    expect(clockMinutes('9:05')).toBe(545);
    expect(clockMinutes('16:45:00')).toBe(1005);
    expect(clockMinutes('00:00')).toBe(0);
  });

  it('refuses anything that is not an hour of the day', () => {
    for (const bad of ['24:00', '12:60', '1230', '', 'ده و نیم', '10:30:15']) {
      expect(clockMinutes(bad)).toBeNull();
    }
  });

  it('writes minutes back as HH:mm, midnight included', () => {
    expect(formatClock(570)).toBe('09:30');
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(24 * 60)).toBe('00:00');
  });

  it('keeps a visit within its day', () => {
    expect(endsByMidnight(23 * 60, 60)).toBe(true);
    expect(endsByMidnight(23 * 60 + 30, 45)).toBe(false);
  });
});
