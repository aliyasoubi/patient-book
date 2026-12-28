import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Text messages to patients: the provider they go through, the wording, who
 * was sent what, and the numbers that asked not to be invited back.
 *
 * Nothing is sent until an administrator connects a provider. The clinic's
 * name and phone start from the letterhead, when it has them.
 */
const TEMPLATES: Array<[kind: string, title: string, body: string]> = [
  [
    'reminder',
    'یادآوری نوبت',
    '{نام} عزیز، نوبت شما در {مطب} {روز} ساعت {ساعت} است. اگر نمی‌توانید بیایید، لطفاً زودتر خبر دهید: {تلفن}\nلغو۱۱',
  ],
  [
    'recall',
    'معاینه دوره‌ای',
    '{نام} عزیز، از آخرین مراجعه شما به {مطب} مدتی گذشته است. یک معاینه کوتاه، مشکل دندان را پیش از درد نشان می‌دهد. برای گرفتن نوبت: {تلفن}\nلغو۱۱',
  ],
  [
    'recall',
    'جرم‌گیری',
    '{نام} عزیز، وقت جرم‌گیری و بررسی لثه شماست. برای گرفتن نوبت با {مطب} تماس بگیرید: {تلفن}\nلغو۱۱',
  ],
  [
    'recall',
    'احوال‌پرسی',
    '{نام} عزیز، مدتی است شما را در {مطب} ندیده‌ایم و جویای حالتان هستیم. هر وقت دندانی نیاز به رسیدگی داشت، خوشحال می‌شویم دوباره ببینیمتان: {تلفن}\nلغو۱۱',
  ],
];

export class Sms1794300000000 implements MigrationInterface {
  name = 'Sms1794300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "sms_settings" (
        "id"          smallint PRIMARY KEY DEFAULT 1,
        "provider"    varchar(16),
        "line"        varchar(20) NOT NULL DEFAULT '',
        "token"       text,
        "clinicName"  varchar(80) NOT NULL DEFAULT '',
        "clinicPhone" varchar(80) NOT NULL DEFAULT '',
        "updatedAt"   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_sms_settings_one_row" CHECK ("id" = 1)
      )`);
    await q.query(`
      INSERT INTO "sms_settings" ("id", "clinicName", "clinicPhone")
      SELECT 1, COALESCE(max("name"), ''), COALESCE(max("phone"), '')
        FROM "clinic_letterhead"`);

    await q.query(`
      CREATE TABLE "sms_templates" (
        "id"        uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "kind"      varchar(16) NOT NULL,
        "title"     varchar(60) NOT NULL,
        "body"      varchar(600) NOT NULL,
        "sortOrder" smallint NOT NULL DEFAULT 0,
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_sms_templates_kind" CHECK ("kind" IN ('reminder', 'recall'))
      )`);
    for (const [i, [kind, title, body]] of TEMPLATES.entries()) {
      await q.query(
        `INSERT INTO "sms_templates" ("kind", "title", "body", "sortOrder")
         VALUES ($1, $2, $3, $4)`,
        [kind, title, body, i],
      );
    }

    await q.query(`
      CREATE TABLE "sms_messages" (
        "id"            uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "kind"          varchar(16) NOT NULL,
        "patientId"     uuid REFERENCES "patients"("id") ON DELETE SET NULL,
        "appointmentId" uuid REFERENCES "appointments"("id") ON DELETE SET NULL,
        "visitDay"      date,
        "visitTime"     time,
        "name"          varchar(160) NOT NULL DEFAULT '',
        "mobile"        varchar(11) NOT NULL,
        "body"          text NOT NULL,
        "status"        varchar(12) NOT NULL DEFAULT 'sending',
        "failure"       varchar(24),
        "provider"      varchar(16) NOT NULL,
        "providerId"    varchar(40),
        "createdById"   uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "createdAt"     timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_sms_messages_kind" CHECK ("kind" IN ('reminder', 'recall')),
        CONSTRAINT "chk_sms_messages_status"
          CHECK ("status" IN ('sending', 'sent', 'failed', 'unknown'))
      )`);
    await q.query(
      `CREATE INDEX "idx_sms_messages_appointment" ON "sms_messages" ("appointmentId")`,
    );
    await q.query(
      `CREATE INDEX "idx_sms_messages_mobile" ON "sms_messages" ("mobile", "createdAt")`,
    );
    await q.query(
      `CREATE INDEX "idx_sms_messages_created" ON "sms_messages" ("createdAt")`,
    );

    await q.query(`
      CREATE TABLE "sms_opt_outs" (
        "mobile"      varchar(11) PRIMARY KEY,
        "name"        varchar(160) NOT NULL DEFAULT '',
        "createdById" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "createdAt"   timestamptz NOT NULL DEFAULT now()
      )`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "sms_opt_outs"`);
    await q.query(`DROP TABLE "sms_messages"`);
    await q.query(`DROP TABLE "sms_templates"`);
    await q.query(`DROP TABLE "sms_settings"`);
  }
}
