import { Injectable, Logger } from '@nestjs/common';

import type { SmsProviderName } from './sms.entity';

/** Why a provider did not take a message, in words the web app can say. */
export type SmsFailure =
  | 'credentials'
  | 'credit'
  | 'line'
  | 'text'
  | 'number'
  | 'unreachable'
  | 'no_answer'
  | 'rejected';

export interface SmsAccount {
  provider: SmsProviderName;
  token: string;
  line: string;
}

export interface OutgoingSms {
  mobile: string;
  body: string;
}

export type SmsOutcome =
  | { status: 'sent'; providerId: string }
  | { status: 'failed' | 'unknown'; failure: SmsFailure };

/** The most either provider's «different text to each» call takes. */
export const MAX_BATCH = 100;

const TIMEOUT_MS = 20_000;

/** The provider's answer, or why there was none. */
type Answer =
  | { ok: true; http: number; body: unknown }
  | { ok: false; failure: 'unreachable' | 'no_answer' };

/**
 * The only place that talks to an SMS provider. Addresses are fixed here
 * rather than typed in settings, so the token cannot be sent elsewhere; and
 * neither it, a number nor a text is ever logged — Kavenegar's address holds
 * the token, so not that either.
 *
 * Kavenegar: https://kavenegar.com/rest.html
 * SMS.ir:    https://api.sms.ir/swagger/v1/swagger.json
 */
@Injectable()
export class SmsGateway {
  private readonly logger = new Logger(SmsGateway.name);

  /** Null when the token is good; asks for the credit, so it costs nothing. */
  async check(account: SmsAccount): Promise<SmsFailure | null> {
    if (account.provider === 'kavenegar') {
      const answer = await this.ask(kavenegarUrl(account, 'account/info'), {});
      if (!answer.ok) return answer.failure;
      const code = kavenegarStatus(answer.body);
      // Asked with a token it cannot read, it answers «no such method».
      return code === 200
        ? null
        : code === 404
          ? 'credentials'
          : kavenegarFailure(code);
    }
    const answer = await this.ask('https://api.sms.ir/v1/credit', {
      headers: { 'x-api-key': account.token },
    });
    if (!answer.ok) return answer.failure;
    return typeof field(answer.body, 'data') === 'number'
      ? null
      : smsirFailure(smsirStatus(answer.body), answer.http);
  }

  /** One outcome for each message, in the order given. */
  async send(
    account: SmsAccount,
    messages: readonly OutgoingSms[],
  ): Promise<SmsOutcome[]> {
    if (messages.length > MAX_BATCH) throw new Error('SMS batch too large');
    if (!messages.length) return [];
    return account.provider === 'kavenegar'
      ? this.viaKavenegar(account, messages)
      : this.viaSmsir(account, messages);
  }

  private async viaKavenegar(
    account: SmsAccount,
    messages: readonly OutgoingSms[],
  ): Promise<SmsOutcome[]> {
    const answer = await this.ask(kavenegarUrl(account, 'sms/sendarray'), {
      method: 'POST',
      body: new URLSearchParams({
        receptor: JSON.stringify(messages.map((m) => m.mobile)),
        sender: JSON.stringify(messages.map(() => account.line)),
        message: JSON.stringify(messages.map((m) => m.body)),
      }),
    });
    if (!answer.ok) return refused(messages, answer.failure);
    const code = kavenegarStatus(answer.body);
    if (code !== 200) {
      this.logger.warn(`kavenegar refused a batch: ${code ?? answer.http}`);
      return refused(messages, kavenegarFailure(code), answer.http);
    }
    const entries = list(field(answer.body, 'entries'));
    return messages.map((_, i) => accepted(field(entries[i], 'messageid')));
  }

  private async viaSmsir(
    account: SmsAccount,
    messages: readonly OutgoingSms[],
  ): Promise<SmsOutcome[]> {
    const answer = await this.ask('https://api.sms.ir/v1/send/likeToLike', {
      method: 'POST',
      headers: {
        'x-api-key': account.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        lineNumber: Number(account.line),
        messageTexts: messages.map((m) => m.body),
        mobiles: messages.map((m) => m.mobile),
        sendDateTime: null,
      }),
    });
    if (!answer.ok) return refused(messages, answer.failure);
    // Taken is told by the numbers it gives the messages, not by its status:
    // it publishes no list of those, and one misread would send them twice.
    const ids = field(field(answer.body, 'data'), 'messageIds');
    if (!Array.isArray(ids)) {
      const code = smsirStatus(answer.body);
      this.logger.warn(`sms.ir refused a batch: ${code ?? answer.http}`);
      return refused(messages, smsirFailure(code, answer.http), answer.http);
    }
    return messages.map((_, i) => accepted(ids[i]));
  }

  private async ask(url: string, init: RequestInit): Promise<Answer> {
    try {
      const res = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await res.text();
      return { ok: true, http: res.status, body: parse(text) };
    } catch (error) {
      // Never connected: nothing was sent. Anything later, no one can say.
      const failure = neverConnected(error) ? 'unreachable' : 'no_answer';
      this.logger.warn(`SMS provider: ${failure}`);
      return { ok: false, failure };
    }
  }
}

const kavenegarUrl = (account: SmsAccount, method: string): string =>
  `https://api.kavenegar.com/v1/${encodeURIComponent(account.token)}/${method}.json`;

const NOT_CONNECTED = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function neverConnected(error: unknown): boolean {
  const code = field(field(error, 'cause'), 'code');
  return typeof code === 'string' && NOT_CONNECTED.has(code);
}

/**
 * Not taken, all of them alike. A provider that broke down while answering
 * (5xx), or answered something that is not its own, may have sent them.
 */
function refused(
  messages: readonly OutgoingSms[],
  failure: SmsFailure,
  http = 0,
): SmsOutcome[] {
  const unsure = failure === 'no_answer' || http >= 500;
  return messages.map(() => ({
    status: unsure ? 'unknown' : 'failed',
    failure: unsure ? 'no_answer' : failure,
  }));
}

/** Taken as a whole, but one with no number of its own was left out: a number it cannot send to. */
function accepted(id: unknown): SmsOutcome {
  return (typeof id === 'number' && id > 0) || (typeof id === 'string' && id)
    ? { status: 'sent', providerId: String(id) }
    : { status: 'failed', failure: 'number' };
}

function kavenegarFailure(code: number | null): SmsFailure {
  switch (code) {
    case 401:
    case 403:
      return 'credentials';
    case 418:
      return 'credit';
    case 412:
      return 'line';
    case 413:
      return 'text';
    case null:
      return 'no_answer';
    default:
      return 'rejected';
  }
}

/** SMS.ir publishes no list with its API; the ones that matter are told apart, the rest are «refused». */
function smsirFailure(code: number | null, http: number): SmsFailure {
  if (http === 401 || http === 403 || code === 10) return 'credentials';
  if (code === null) return 'no_answer';
  return 'rejected';
}

const kavenegarStatus = (body: unknown): number | null =>
  numeric(field(field(body, 'return'), 'status'));
const smsirStatus = (body: unknown): number | null =>
  numeric(field(body, 'status'));

const numeric = (v: unknown): number | null =>
  typeof v === 'number' ? v : null;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function field(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[name]
    : undefined;
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
