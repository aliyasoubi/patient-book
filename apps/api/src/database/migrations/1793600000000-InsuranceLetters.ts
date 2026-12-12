import { MigrationInterface, QueryRunner } from 'typeorm';

import { loosePersianKey, normalizeForDisplay } from '../../domain';

/**
 * The two letters the practice is asked for most, as drafts to start from.
 * Supplementary insurers pay for treatment and implants but not cosmetic
 * work, so neither draft picks its services from «زیبایی» (veneers,
 * bleaching). The implant draft takes «عمومی» too, for the crown, and says
 * the surgery, fixture and crown are priced apart: an insurer pays an
 * implant in two parts and wants them separate.
 */
const DRAFTS: [title: string, categories: string[], body: string][] = [
  [
    'صورتحساب خدمات درمانی',
    ['عمومی', 'جراحی'],
    'احتراماً، بدین‌وسیله گواهی می‌شود بیمار نام‌برده جهت درمان به این مطب مراجعه نموده و خدمات دندانپزشکی زیر برای ایشان انجام شده است. هزینهٔ این خدمات به شرح جدول زیر از بیمار دریافت گردیده است.',
  ],
  [
    'صورتحساب ایمپلنت',
    ['ایمپلنت', 'جراحی', 'عمومی'],
    'احتراماً، بدین‌وسیله گواهی می‌شود درمان ایمپلنت برای بیمار نام‌برده در این مطب انجام شده است. هزینهٔ جراحی، فیکسچر و روکش به تفکیک در جدول زیر آمده و از بیمار دریافت گردیده است.',
  ],
];

/**
 * Drafts of the letter a patient takes to their supplementary insurer, and
 * the letters issued from them. An issued letter keeps its own copy of the
 * paragraph and services, so changing a draft never rewrites a letter an
 * insurer already holds.
 */
export class InsuranceLetters1793600000000 implements MigrationInterface {
  name = 'InsuranceLetters1793600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "insurance_letter_templates" (
        "id"               uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "title"            varchar(80) NOT NULL,
        "normalizedTitle"  varchar(80) NOT NULL,
        "body"             text NOT NULL,
        "categories"       jsonb NOT NULL,
        "createdAt"        timestamptz NOT NULL DEFAULT now(),
        "updatedAt"        timestamptz NOT NULL DEFAULT now(),
        "version"          integer NOT NULL DEFAULT 1
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "idx_insurance_letter_templates_normalized_title"
         ON "insurance_letter_templates" ("normalizedTitle")`,
    );
    await q.query(`
      CREATE TABLE "patient_insurance_letters" (
        "id"           uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "number"       SERIAL UNIQUE,
        "patientId"    uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
        "title"        varchar(80) NOT NULL,
        "insurer"      varchar(80),
        "serviceDate"  varchar(10),
        "body"         text NOT NULL,
        "lines"        jsonb NOT NULL,
        "issuedAt"     timestamptz NOT NULL DEFAULT now(),
        "createdById"  uuid REFERENCES "users"("id") ON DELETE SET NULL
      )`);
    await q.query(
      `CREATE INDEX "idx_patient_insurance_letters_patient"
         ON "patient_insurance_letters" ("patientId", "issuedAt")`,
    );

    for (const [title, categories, body] of DRAFTS) {
      await q.query(
        `INSERT INTO "insurance_letter_templates"
           ("title", "normalizedTitle", "body", "categories")
         VALUES ($1, $2, $3, $4)`,
        [
          normalizeForDisplay(title),
          loosePersianKey(title),
          body,
          JSON.stringify(categories),
        ],
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "patient_insurance_letters"`);
    await q.query(`DROP TABLE "insurance_letter_templates"`);
  }
}
