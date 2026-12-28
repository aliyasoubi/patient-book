import type { SmsFailure } from './data/sms.model';

/** Literal keys, so the i18n check sees every one. */
export const SMS_FAILURES: Readonly<Record<SmsFailure, string>> = {
  credentials: 'sms.failure.credentials',
  credit: 'sms.failure.credit',
  line: 'sms.failure.line',
  text: 'sms.failure.text',
  number: 'sms.failure.number',
  unreachable: 'sms.failure.unreachable',
  no_answer: 'sms.failure.noAnswer',
  rejected: 'sms.failure.rejected',
};

/** How many messages a text is charged as: 70 letters in one, 67 in each once it is split. */
export function smsParts(text: string): number {
  return text.length <= 70 ? 1 : Math.ceil(text.length / 67);
}
