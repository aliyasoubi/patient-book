import { describe, expect, it } from '@jest/globals';
import type { Request } from 'express';

import { accountTracker } from './sign-in-limit';

const from = (ip: string, body?: unknown) => ({ ip, body }) as Request;

describe('accountTracker', () => {
  it('counts two accounts at one clinic apart', () => {
    expect(accountTracker(from('1.1.1.1', { username: 'sara' }))).not.toBe(
      accountTracker(from('1.1.1.1', { username: 'reza' })),
    );
  });

  it('counts every spelling of one account together, as sign-in reads it', () => {
    expect(accountTracker(from('1.1.1.1', { username: 'SARA' }))).toBe(
      accountTracker(from('1.1.1.1', { username: 'sara' })),
    );
  });

  it('does not let another address use up an account’s tries', () => {
    expect(accountTracker(from('2.2.2.2', { username: 'sara' }))).not.toBe(
      accountTracker(from('1.1.1.1', { username: 'sara' })),
    );
  });

  it('counts a body it cannot read as one account', () => {
    const none = accountTracker(from('1.1.1.1'));
    expect(accountTracker(from('1.1.1.1', { username: { a: 1 } }))).toBe(none);
    expect(accountTracker(from('1.1.1.1', {}))).toBe(none);
  });
});
