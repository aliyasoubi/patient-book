/** What a message can fill in by itself, as staff write it: «{نام}». */
export const SMS_FIELDS = {
  name: '{نام}',
  day: '{روز}',
  time: '{ساعت}',
  clinic: '{مطب}',
  phone: '{تلفن}',
} as const;

export type SmsField = keyof typeof SMS_FIELDS;

const NAMES: ReadonlySet<string> = new Set(Object.values(SMS_FIELDS));

/** A brace that is not one of {@link SMS_FIELDS} would reach the patient as it stands. */
export function hasUnknownField(body: string): boolean {
  const rest = [...NAMES].reduce((s, name) => s.replaceAll(name, ''), body);
  return /[{}]/.test(rest);
}

/** An invitation names no visit, so it has no day or hour to fill in. */
export function namesVisit(body: string): boolean {
  return body.includes(SMS_FIELDS.day) || body.includes(SMS_FIELDS.time);
}

/** A field with nothing to put in it stays open, so a preview shows what is missing. */
export function fillText(
  body: string,
  values: Partial<Record<SmsField, string>>,
): string {
  return (Object.keys(SMS_FIELDS) as SmsField[])
    .reduce(
      (s, f) => s.replaceAll(SMS_FIELDS[f], () => values[f] || SMS_FIELDS[f]),
      body,
    )
    .trim();
}
