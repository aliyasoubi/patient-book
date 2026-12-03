import type { PrescriptionTemplate } from '../../core/models/common.model';

const byTitle = new Intl.Collator('fa');

/** In alphabetical order: what is picked from at the printer, found by name. */
export function sortTemplates(templates: readonly PrescriptionTemplate[]): PrescriptionTemplate[] {
  return [...templates].sort((a, b) => byTitle.compare(a.title, b.title));
}

/** «20» is a count and prints as «#20»; words («یک ورق») print as they are. */
export function quantityLabel(quantity: string | null): string {
  if (!quantity) return '';
  return isCount(quantity) ? `#${quantity}` : quantity;
}

export function isCount(quantity: string | null): boolean {
  return !!quantity && /^\d+$/.test(quantity);
}
