/**
 * One drug on a prescription, as the clinic writes it: the drug with its form
 * and strength in Latin («Cap. Amoxicillin 500mg»), how many («20», printed
 * «#20»; or words, «یک ورق»), and how to take it in Persian («هر 8 ساعت»).
 */
export interface PrescriptionLine {
  drug: string;
  quantity: string | null;
  instruction: string | null;
}

/** More than this is not a prescription the clinic writes. */
export const MAX_PRESCRIPTION_LINES = 12;
