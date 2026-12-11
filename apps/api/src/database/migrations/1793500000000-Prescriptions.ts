import { MigrationInterface, QueryRunner } from 'typeorm';

import { loosePersianKey, normalizeForDisplay } from '../../domain';

type Line = [drug: string, quantity: string | null, instruction: string | null];

const EVERY_8_HOURS = 'هر 8 ساعت';
const MOUTHWASH = 'روزی دو مرتبه به مدت یک دقیقه در دهان چرخانده شود.';

/**
 * The practice's ready-made prescriptions as it handed them over: one Word
 * file each («نسخه ها.zip»), copied line for line. Two of the files did not
 * hold what their names said, so those start under a name for what is in
 * them: «نسخه-کترولاک-دگزا» had no ketorolac (its drugs are below as
 * «کلیندامایسین و آموکسی‌سیلین»), and «نسخه-دیازپام-2» was the second
 * children's prescription word for word, so it is that one, once. Only the
 * spelling of two drug names is corrected; doses and units are as written,
 * for the dentist to review on the page.
 */
const TEMPLATES: [title: string, lines: Line[]][] = [
  [
    'آبسه',
    [
      ['Amp. Penicillin 800/000', '4', 'هر 12 ساعت'],
      ['Amp. Dexamethasone', '1', null],
      ['Cap. Amoxicillin 500mg', '20', EVERY_8_HOURS],
      ['Tab. Metronidazole 250mg', '20', EVERY_8_HOURS],
      ['Cap. Novafen', '10', EVERY_8_HOURS],
    ],
  ],
  [
    'اطفال',
    [
      ['SUSP. Amoxicillin 250ml', '1', EVERY_8_HOURS],
      ['Syr. Ibuprofen', '1', EVERY_8_HOURS],
    ],
  ],
  [
    'اطفال 2',
    [
      ['SUSP. Amoxicillin 250ml', '1', EVERY_8_HOURS],
      ['Syr. Ibuprofen', '1', EVERY_8_HOURS],
      ['Amp. Penicillin 6.3.3', '2', 'هر 12 ساعت. حتما قبل از تزریق تست شود.'],
    ],
  ],
  [
    'ایمپلنت',
    [
      ['Amp. Dexamethasone', '1', null],
      ['M.W Chlorhexidine', '1', MOUTHWASH],
      ['Cap. Amoxicillin 500mg', '20', EVERY_8_HOURS],
      ['Tab. Metronidazole 250mg', '20', EVERY_8_HOURS],
      ['Cap. Novafen', '10', EVERY_8_HOURS],
      ['Amp. Ketorolac', '1', null],
    ],
  ],
  [
    'جراحی',
    [
      ['Amp. Ketorolac', '1', null],
      ['Cap. Amoxicillin 500mg', '20', EVERY_8_HOURS],
      ['Tab. Metronidazole 250mg', '20', EVERY_8_HOURS],
      ['Cap. Novafen', '10', EVERY_8_HOURS],
      ['M.W Chlorhexidine', '1', MOUTHWASH],
    ],
  ],
  [
    'درمان ریشه',
    [
      ['Amp. Ketorolac', '1', null],
      ['Cap. Amoxicillin 500mg', '20', EVERY_8_HOURS],
      ['Tab. Metronidazole 250mg', '20', EVERY_8_HOURS],
      ['Cap. Novafen', '10', EVERY_8_HOURS],
      ['Amp. Dexamethasone', '1', null],
    ],
  ],
  ['دیازپام 5', [['Tab. Diazepam 5ml', 'یک ورق', 'نیم ساعت قبل خواب']]],
  [
    'کلیندامایسین و آموکسی‌سیلین',
    [
      ['Amp. Clindamycin 300mg', '2', 'هر 24 ساعت'],
      ['Cap. Amoxicillin 500mg', '20', EVERY_8_HOURS],
      ['Tab. Metronidazole 250mg', '20', EVERY_8_HOURS],
      ['Cap. Novafen', '10', EVERY_8_HOURS],
      ['Amp. Dexamethasone', '1', null],
    ],
  ],
  [
    'کلیندامایسین',
    [
      ['Amp. Dexamethasone', '1', null],
      ['Amp. Clindamycin 300mg', '2', 'هر 24 ساعت'],
    ],
  ],
];

/**
 * Ready-made prescriptions, and the ones printed for each patient. A printed
 * one keeps its own copy of the lines, so changing a ready-made one never
 * rewrites what a patient was handed.
 */
export class Prescriptions1793500000000 implements MigrationInterface {
  name = 'Prescriptions1793500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "prescription_templates" (
        "id"               uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "title"            varchar(80) NOT NULL,
        "normalizedTitle"  varchar(80) NOT NULL,
        "lines"            jsonb NOT NULL,
        "createdAt"        timestamptz NOT NULL DEFAULT now(),
        "updatedAt"        timestamptz NOT NULL DEFAULT now(),
        "version"          integer NOT NULL DEFAULT 1
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "idx_prescription_templates_normalized_title"
         ON "prescription_templates" ("normalizedTitle")`,
    );
    await q.query(`
      CREATE TABLE "patient_prescriptions" (
        "id"           uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "patientId"    uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
        "title"        varchar(80) NOT NULL,
        "lines"        jsonb NOT NULL,
        "issuedAt"     timestamptz NOT NULL DEFAULT now(),
        "createdById"  uuid REFERENCES "users"("id") ON DELETE SET NULL
      )`);
    await q.query(
      `CREATE INDEX "idx_patient_prescriptions_patient"
         ON "patient_prescriptions" ("patientId", "issuedAt")`,
    );

    for (const [title, lines] of TEMPLATES) {
      await q.query(
        `INSERT INTO "prescription_templates" ("title", "normalizedTitle", "lines")
         VALUES ($1, $2, $3)`,
        [
          normalizeForDisplay(title),
          loosePersianKey(title),
          JSON.stringify(
            lines.map(([drug, quantity, instruction]) => ({
              drug,
              quantity,
              instruction,
            })),
          ),
        ],
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "patient_prescriptions"`);
    await q.query(`DROP TABLE "prescription_templates"`);
  }
}
