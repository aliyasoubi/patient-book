const byTitle = new Intl.Collator('fa');

/** In alphabetical order: what is picked from at the printer, found by name. */
export function sortTemplates<T extends { title: string }>(templates: readonly T[]): T[] {
  return [...templates].sort((a, b) => byTitle.compare(a.title, b.title));
}
