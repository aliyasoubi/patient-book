import { MigrationInterface, QueryRunner } from 'typeorm';

import { loosePersianKey, normalizeForDisplay } from '../../domain';

type Draft = [
  kind: 'invoice' | 'estimate',
  title: string,
  categories: string[],
  services: string[],
  body: string,
];

/**
 * A draft for each treatment patients most often claim, with its usual
 * services already listed. A service named as the price list names it brings
 * its price; «فیکسچر ایمپلنت» is on no list, because its price is the brand's.
 *
 * An `invoice` is for work done and paid; an `estimate` introduces the
 * patient before treatment, for an insurer that approves an implant or a
 * crown first. None picks from «زیبایی», which insurers refuse.
 */
const DRAFTS: Draft[] = [
  [
    'invoice',
    'صورتحساب ترمیم دندان',
    ['عمومی'],
    ['ترمیم'],
    'احتراماً، بدین‌وسیله گواهی می‌شود ترمیم دندان بیمار نام‌برده به شرح جدول زیر در این مطب انجام شده و هزینهٔ آن از بیمار دریافت گردیده است.',
  ],
  [
    'invoice',
    'صورتحساب درمان ریشه و روکش',
    ['عمومی'],
    ['اندو تخصصی', 'پست ریختگی', 'روکش'],
    'احتراماً، بدین‌وسیله گواهی می‌شود درمان ریشه و روکش دندان بیمار نام‌برده در این مطب انجام شده است. هزینهٔ هر مرحله به تفکیک در جدول زیر آمده و از بیمار دریافت گردیده است.',
  ],
  [
    'invoice',
    'صورتحساب جرم‌گیری',
    ['عمومی'],
    ['جرم‌گیری'],
    'احتراماً، بدین‌وسیله گواهی می‌شود جرم‌گیری دندان‌های بیمار نام‌برده در این مطب انجام شده و هزینهٔ آن به شرح جدول زیر از بیمار دریافت گردیده است.',
  ],
  [
    'invoice',
    'صورتحساب کشیدن و جراحی دندان',
    ['جراحی'],
    ['جراحی عقل'],
    'احتراماً، بدین‌وسیله گواهی می‌شود کشیدن یا جراحی دندان بیمار نام‌برده به شرح جدول زیر در این مطب انجام شده و هزینهٔ آن از بیمار دریافت گردیده است.',
  ],
  [
    'invoice',
    'صورتحساب جراحی لثه',
    ['جراحی'],
    ['جراحی افزایش طول تاج هر دندان'],
    'احتراماً، بدین‌وسیله گواهی می‌شود جراحی لثهٔ بیمار نام‌برده به شرح جدول زیر در این مطب انجام شده و هزینهٔ آن از بیمار دریافت گردیده است.',
  ],
  [
    'estimate',
    'معرفی بیمار و برآورد هزینهٔ درمان',
    ['عمومی', 'جراحی'],
    [],
    'احتراماً، بیمار نام‌برده جهت بررسی و تأیید هزینهٔ درمان معرفی می‌گردد. درمان‌های زیر برای ایشان در این مطب پیش‌بینی شده و هنوز انجام نشده است. مبالغ جدول، برآورد هزینه است.',
  ],
  [
    'estimate',
    'معرفی بیمار و برآورد هزینهٔ ایمپلنت',
    ['ایمپلنت', 'جراحی', 'عمومی'],
    ['جراحی ایمپلنت', 'فیکسچر ایمپلنت', 'روکش'],
    'احتراماً، بیمار نام‌برده جهت بررسی و تأیید هزینهٔ ایمپلنت معرفی می‌گردد. مراحل زیر برای ایشان در این مطب پیش‌بینی شده و هنوز انجام نشده است. مبالغ جدول، برآورد هزینه است.',
  ],
];

/** The first release's implant draft, given the services its paragraph names. */
const IMPLANT_DRAFT = 'صورتحساب ایمپلنت';
const IMPLANT_SERVICES = ['جراحی ایمپلنت', 'فیکسچر ایمپلنت', 'روکش'];

/**
 * Insurance letters by treatment: a draft says whether it is an invoice or
 * an estimate and lists its usual services; an issued letter keeps the
 * patient's name and national id as they were printed; and the dentist's
 * letterhead, for paper that has none and for a PDF.
 *
 * Only adds. A draft whose title the practice already uses keeps its words
 * and headings; it only gets the two new columns filled.
 */
export class InsuranceLetterDrafts1793800000000 implements MigrationInterface {
  name = 'InsuranceLetterDrafts1793800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "insurance_letter_templates"
        ADD COLUMN "kind" varchar(10) NOT NULL DEFAULT 'invoice'
          CONSTRAINT "chk_insurance_letter_templates_kind"
          CHECK ("kind" IN ('invoice', 'estimate')),
        ADD COLUMN "services" jsonb NOT NULL DEFAULT '[]'`);

    // Nullable: the previous release, if shipped again, does not write them.
    await q.query(`
      ALTER TABLE "patient_insurance_letters"
        ADD COLUMN "patientName" varchar(210),
        ADD COLUMN "nationalId" varchar(10)`);
    await q.query(`
      UPDATE "patient_insurance_letters" l
         SET "patientName" = TRIM(p."firstName" || ' ' || p."lastName"),
             "nationalId" = p."nationalId"
        FROM "patients" p
       WHERE p."id" = l."patientId"`);

    // One practice, one letterhead: a single row, there from the start.
    await q.query(`
      CREATE TABLE "clinic_letterhead" (
        "id"         smallint PRIMARY KEY DEFAULT 1
          CONSTRAINT "chk_clinic_letterhead_single" CHECK ("id" = 1),
        "name"       varchar(80) NOT NULL DEFAULT '',
        "title"      varchar(120) NOT NULL DEFAULT '',
        "licenseNo"  varchar(20) NOT NULL DEFAULT '',
        "phone"      varchar(80) NOT NULL DEFAULT '',
        "address"    varchar(200) NOT NULL DEFAULT '',
        "topMm"      smallint NOT NULL DEFAULT 48,
        "bottomMm"   smallint NOT NULL DEFAULT 26,
        "updatedAt"  timestamptz NOT NULL DEFAULT now(),
        "version"    integer NOT NULL DEFAULT 1
      )`);
    await q.query(`INSERT INTO "clinic_letterhead" DEFAULT VALUES`);

    await q.query(
      `UPDATE "insurance_letter_templates" SET "services" = $2
        WHERE "normalizedTitle" = $1`,
      [loosePersianKey(IMPLANT_DRAFT), JSON.stringify(IMPLANT_SERVICES)],
    );
    for (const [kind, title, categories, services, body] of DRAFTS) {
      await q.query(
        `INSERT INTO "insurance_letter_templates"
           ("kind", "title", "normalizedTitle", "body", "categories", "services")
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT ("normalizedTitle") DO UPDATE
           SET "kind" = EXCLUDED."kind", "services" = EXCLUDED."services"`,
        [
          kind,
          normalizeForDisplay(title),
          loosePersianKey(title),
          body,
          JSON.stringify(categories),
          JSON.stringify(services.map(normalizeForDisplay)),
        ],
      );
    }
  }

  /** Drafts this added stay: by now some may be the practice's own wording. */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "clinic_letterhead"`);
    await q.query(`
      ALTER TABLE "patient_insurance_letters"
        DROP COLUMN "nationalId",
        DROP COLUMN "patientName"`);
    await q.query(`
      ALTER TABLE "insurance_letter_templates"
        DROP COLUMN "services",
        DROP COLUMN "kind"`);
  }
}
