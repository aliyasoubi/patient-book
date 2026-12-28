import { applyDecorators, SetMetadata } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

const SIGN_IN_KEY = 'signIn';
const MINUTE = 60_000;

/** One account's tries from one address, a minute. */
export const TRIES_PER_ACCOUNT = 5;
/** Everyone's tries from one address, a minute: a whole clinic at opening time. */
export const TRIES_PER_ADDRESS = 20;

/**
 * Whose tries are counted together: this account's, from this address. The
 * name is folded as sign-in looks it up, so another spelling of the same
 * account is not five more tries. The address stays in, so a stranger
 * guessing at an account cannot lock its owner out from elsewhere.
 */
export function accountTracker(req: Request): string {
  const { username } = (req.body ?? {}) as { username?: unknown };
  const account = typeof username === 'string' ? username.toLowerCase() : '';
  return `${req.ip}|${account}`;
}

/**
 * Password guessing is the realistic attack on a clinic's public URL. The
 * clinic's own staff all arrive from one address, though, so the tight limit
 * is on each account and a looser one on the address: the second receptionist
 * is not kept out by the first, and trying one password on every account
 * still runs into a wall.
 */
export const SignInLimit = () =>
  applyDecorators(
    SetMetadata(SIGN_IN_KEY, true),
    Throttle({
      default: {
        limit: TRIES_PER_ACCOUNT,
        ttl: MINUTE,
        getTracker: (req) => accountTracker(req as Request),
      },
    }),
  );

export const THROTTLERS: ThrottlerOptions[] = [
  { name: 'default', ttl: MINUTE, limit: 300 },
  {
    name: 'address',
    ttl: MINUTE,
    limit: TRIES_PER_ADDRESS,
    skipIf: (context) =>
      !Reflect.getMetadata(SIGN_IN_KEY, context.getHandler()),
  },
];
