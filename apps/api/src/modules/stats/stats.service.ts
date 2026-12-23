import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Patient } from '../patients/patient.entity';
import { inactiveSql, lastSeenSql } from '../patients/patient-query.builder';
import { SurgeryQueueItem } from '../surgery/surgery-queue-item.entity';
import {
  callsTodayBounds,
  callsTodaySql,
  followUpState,
  followUpWindow,
  openFollowUpSql,
} from '../surgery/follow-up';
import {
  overdueSql,
  partsOverdueSql,
  todayIso,
  toBookSql,
} from '../labs/lab-stage';
import {
  expiryHorizon,
  expirySoonSql,
  reorderSql,
} from '../inventory/inventory-stock';
import { JalaliDate } from '../../domain';

/** Age buckets the statistics page groups patients into. */
export type AgeBandKey =
  'under_13' | '13_19' | '20_29' | '30_39' | '40_49' | '50_64' | '65_plus';

/**
 * The front desk's work: each count is a list someone has to go through, and
 * each matches the filter its dashboard tile links to. Nothing here describes
 * the practice — that is {@link PracticeStats}, on its own page.
 */
export interface DashboardSummary {
  /** Patient records the import flagged for a human to check. */
  needsReview: number;
  /** Open follow-ups in the coming seven days — who to call this week. */
  followUpsThisWeek: number;
  /** Follow-ups whose month has passed without being marked done. */
  followUpsOverdue: number;
  /** Patients to call today: the follow-up list's «تماس امروز». */
  callsToday: number;
  /** Today's page of the appointment book: every booking not called off. */
  appointmentsToday: number;
  /** Lab work past the day the lab said it would be back — whose lab to call. */
  labsOverdue: number;
  /** Lab work that is back with no booking for the patient yet — the front desk's list. */
  labsToBook: number;
  /** Stock at or under the reorder level staff set — what to order. */
  inventoryReorder: number;
  /** Stock on the shelf past or within 90 days of its expiry — what to use first. */
  inventoryExpiring: number;
  /** Patients whose last visit is over a year ago — the recall list. */
  inactiveOverYear: number;
}

/** How the practice looks: totals and breakdowns for the statistics page. */
export interface PracticeStats {
  totals: {
    patients: number;
    archived: number;
    implantCases: number;
    orthoCases: number;
    /** Patients seen in the last six months. */
    recentlyActive: number;
  };
  gender: Array<{ key: string; count: number }>;
  topTreatments: Array<{
    code: string;
    nameFa: string;
    icon: string;
    color: string;
    count: number;
  }>;
  topReferrals: Array<{
    id: string;
    name: string;
    kind: string;
    count: number;
  }>;
  /** New patients per Jalali month over the last two years. */
  newPatientsByMonth: Array<{ month: string; count: number }>;
  /** `band` is a stable key such as `30_39`; the client renders the label. */
  ageBands: Array<{ band: AgeBandKey; count: number }>;
}

/**
 * Count dates per Jalali month, oldest first. `yyyy/MM` keys sort as text,
 * and a date the calendar cannot place is skipped rather than invented.
 */
export function countByJalaliMonth(
  dates: ReadonlyArray<Date | string>,
): Array<{ month: string; count: number }> {
  const counts = new Map<string, number>();
  for (const value of dates) {
    const month = JalaliDate.fromStored(value, 'month')?.format();
    if (!month) continue;
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, count]) => ({ month, count }));
}

@Injectable()
export class StatsService {
  constructor(
    @InjectRepository(Patient) private readonly patients: Repository<Patient>,
    @InjectRepository(SurgeryQueueItem)
    private readonly surgery: Repository<SurgeryQueueItem>,
  ) {}

  async dashboard(): Promise<DashboardSummary> {
    const week = followUpWindow('week');
    const overdue = followUpWindow('overdue');
    const calls = callsTodayBounds();
    const [row] = await this.patients.query<Array<Record<string, string>>>(
      `
      SELECT
        (SELECT count(*) FROM patients
          WHERE "deletedAt" IS NULL AND jsonb_array_length("dataIssues") > 0)         AS "needsReview",
        -- Windows come from followUpWindow(), on the Jalali calendar, so
        -- these agree with the list's own filters to the day.
        (SELECT count(*) FROM surgery_queue s
          WHERE s."deletedAt" IS NULL AND ${openFollowUpSql('s')}
            AND s."followUpDate" BETWEEN $1 AND $2)                                    AS "followUpsThisWeek",
        (SELECT count(*) FROM surgery_queue s
          WHERE s."deletedAt" IS NULL AND ${openFollowUpSql('s')}
            AND s."followUpDate" <= $3)                                                AS "followUpsOverdue",
        (SELECT count(*) FROM surgery_queue s
          WHERE s."deletedAt" IS NULL AND ${callsTodaySql('s', '$6', '$7')})          AS "callsToday",
        -- What the schedule's day view, which the tile opens, shows for today.
        (SELECT count(*) FROM appointments a
          WHERE a.day = $4 AND a.status <> 'cancelled')                                 AS "appointmentsToday",
        -- What the board's late filter, which the tile opens, lists: work
        -- late at the lab and parts late from it.
        (SELECT count(*) FROM lab_cases c
          WHERE c."deletedAt" IS NULL
            AND (${overdueSql('c', '$4')} OR ${partsOverdueSql('c', '$4')}))      AS "labsOverdue",
        (SELECT count(*) FROM lab_cases c
          WHERE c."deletedAt" IS NULL AND ${toBookSql('c')})                           AS "labsToBook",
        -- The inventory list's own filters, from inventory-stock.ts.
        (SELECT count(*) FROM inventory_items i
          WHERE i."deletedAt" IS NULL AND ${reorderSql('i')})                         AS "inventoryReorder",
        (SELECT count(*) FROM inventory_items i
          WHERE i."deletedAt" IS NULL AND ${expirySoonSql('i', '$5')})                AS "inventoryExpiring",
        -- The patient list's inactiveMonths=12 filter, which the tile opens.
        (SELECT count(*) FROM patients p
          WHERE p."deletedAt" IS NULL
            AND ${inactiveSql('p', `now() - interval '12 months'`, '$4')})          AS "inactiveOverYear"
    `,
      [
        week.from,
        week.to,
        overdue.to,
        todayIso(),
        expiryHorizon(),
        calls.today,
        calls.monthEnd,
      ],
    );

    const n = (key: string): number => Number(row?.[key] ?? 0);
    return {
      needsReview: n('needsReview'),
      followUpsThisWeek: n('followUpsThisWeek'),
      followUpsOverdue: n('followUpsOverdue'),
      callsToday: n('callsToday'),
      appointmentsToday: n('appointmentsToday'),
      labsOverdue: n('labsOverdue'),
      labsToBook: n('labsToBook'),
      inventoryReorder: n('inventoryReorder'),
      inventoryExpiring: n('inventoryExpiring'),
      inactiveOverYear: n('inactiveOverYear'),
    };
  }

  async overview(): Promise<PracticeStats> {
    const q = <T>(sql: string): Promise<T[]> => this.patients.query<T[]>(sql);

    const [totals, gender, topTreatments, topReferrals, monthly, ageBands] =
      await Promise.all([
        q<Record<string, string>>(`
        SELECT
          (SELECT count(*) FROM patients WHERE "deletedAt" IS NULL)                    AS patients,
          (SELECT count(*) FROM patients WHERE "deletedAt" IS NOT NULL)                AS archived,
          (SELECT count(*) FROM implant_cases WHERE "deletedAt" IS NULL)                 AS "implantCases",
          (SELECT count(*) FROM ortho_cases WHERE "deletedAt" IS NULL)                   AS "orthoCases",
          (SELECT count(*) FROM patients p
            WHERE p."deletedAt" IS NULL
              AND ${lastSeenSql('p')} >= now() - interval '6 months')                 AS "recentlyActive"`),
        q<{ key: string; count: string }>(`
        SELECT gender AS key, count(*)::text AS count FROM patients
        WHERE "deletedAt" IS NULL GROUP BY gender ORDER BY count(*) DESC`),
        q<Record<string, string>>(`
        SELECT t.code, t."nameFa", t.icon, t.color, count(*)::text AS count
        FROM patient_treatments pt
        JOIN treatment_types t ON t.id = pt."treatmentTypeId"
        JOIN patients p ON p.id = pt."patientId" AND p."deletedAt" IS NULL
        GROUP BY t.code, t."nameFa", t.icon, t.color, t."sortOrder"
        ORDER BY count(*) DESC`),
        q<Record<string, string>>(`
        SELECT rs.id, rs.name, rs.kind, count(*)::text AS count
        FROM patients p JOIN referral_sources rs ON rs.id = p."referralSourceId"
        WHERE p."deletedAt" IS NULL
        GROUP BY rs.id, rs.name, rs.kind ORDER BY count(*) DESC LIMIT 10`),
        // The dates come out raw and are bucketed by Jalali month in
        // {@link countByJalaliMonth}. Grouping in SQL would mean Gregorian
        // months — Postgres has no Jalali date_trunc — and a Gregorian month
        // straddles two Jalali ones, so "September" relabelled as Shahrivar
        // would carry a week of Mehr's patients. Two years of first visits is
        // a few hundred rows; counting them here is cheaper than being wrong.
        q<{ date: Date | string }>(`
        SELECT "firstVisitAt" AS date
        FROM patients
        WHERE "deletedAt" IS NULL AND "firstVisitAt" IS NOT NULL
          AND "firstVisitAt" >= (now() - interval '24 months')`),
        q<{ band: string; count: string }>(`
        -- Stable band keys, not labels: the client owns the wording, and the
        -- bounds travel with them so it can format them for any locale.
        SELECT CASE
                 WHEN age < 13  THEN 'under_13'
                 WHEN age < 20  THEN '13_19'
                 WHEN age < 30  THEN '20_29'
                 WHEN age < 40  THEN '30_39'
                 WHEN age < 50  THEN '40_49'
                 WHEN age < 65  THEN '50_64'
                 ELSE '65_plus'
               END AS band,
               count(*)::text AS count
        FROM (
          SELECT date_part('year', age("birthDate"))::int AS age
          FROM patients WHERE "deletedAt" IS NULL AND "birthDate" IS NOT NULL
        ) a
        WHERE age BETWEEN 0 AND 120
        GROUP BY band
        ORDER BY min(age)`),
      ]);

    const t = totals[0] ?? {};
    return {
      totals: {
        patients: Number(t.patients ?? 0),
        archived: Number(t.archived ?? 0),
        implantCases: Number(t.implantCases ?? 0),
        orthoCases: Number(t.orthoCases ?? 0),
        recentlyActive: Number(t.recentlyActive ?? 0),
      },
      gender: gender.map((g) => ({ key: g.key, count: Number(g.count) })),
      topTreatments: topTreatments.map((r) => ({
        code: r.code,
        nameFa: r.nameFa,
        icon: r.icon,
        color: r.color,
        count: Number(r.count),
      })),
      topReferrals: topReferrals.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        count: Number(r.count),
      })),
      newPatientsByMonth: countByJalaliMonth(monthly.map((m) => m.date)),
      ageBands: ageBands.map((a) => ({
        band: a.band as AgeBandKey,
        count: Number(a.count),
      })),
    };
  }

  /**
   * Who to call in the coming week, for the dashboard panel — exactly the
   * rows the `followUpsThisWeek` total counts, soonest first, so the panel
   * and the tile above it can never disagree. Missed ones have their own
   * tile and list. All of them, not a preview: the calendar lists each day
   * from these rows, so a cut-off row would read as a free day.
   */
  async followUpsThisWeek(): Promise<unknown[]> {
    const { from, to } = followUpWindow('week');
    const rows = await this.surgery
      .createQueryBuilder('s')
      .leftJoinAndSelect('s.patient', 'p')
      .where(openFollowUpSql('s'))
      .andWhere('s."followUpDate" BETWEEN :from AND :to', { from, to })
      .orderBy('s.followUpDate', 'ASC')
      .addOrderBy('s.id', 'ASC')
      .getMany();

    return rows.map((s) => ({
      id: s.id,
      recordedName: s.recordedName,
      implantRegistryNo: s.implantRegistryNo,
      patientId: s.patient?.id ?? null,
      mobile: s.patient?.mobile ?? null,
      followUpDate: s.followUpDate
        ? (JalaliDate.fromStored(s.followUpDate)?.format() ?? null)
        : null,
      followUpState: followUpState(s),
      hasNameMismatch: s.hasNameMismatch,
    }));
  }
}
