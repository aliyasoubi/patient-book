/**
 * One service on an insurance letter, as the insurer reads it: what was
 * done, on which tooth, and what it cost in rials. The day is the letter's.
 */
export interface InsuranceLetterLine {
  service: string;
  /** «36», «16 و 17»; null where the work is not on one tooth, as scaling is. */
  tooth: string | null;
  /** In rials. */
  amount: number;
}

/**
 * What a letter is for: `invoice`, work done and paid; `estimate`, the
 * patient introduced before treatment, for the insurer to approve its cost.
 */
export const INSURANCE_LETTER_KINDS = ['invoice', 'estimate'] as const;
export type InsuranceLetterKind = (typeof INSURANCE_LETTER_KINDS)[number];

/** More than this is more than one visit's work: it is two letters. */
export const MAX_INSURANCE_LETTER_LINES = 12;
