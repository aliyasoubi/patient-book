import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { format as formatJalali } from 'date-fns-jalali';
import { EntityManager, In, Not, Repository } from 'typeorm';

import { InventoryItem } from './inventory-item.entity';
import { InventoryLot } from './inventory-lot.entity';
import { InventoryMovement } from './inventory-movement.entity';
import { loadLots, writeMovement } from './inventory-ledger';
import {
  BRANDS,
  canonicalBrand,
  normalizeSpec,
  TRACEABLE,
  usedPerPatient,
} from './inventory-catalog';
import { Patient } from '../patients/patient.entity';
import { ImplantRegistryService } from '../implants/implant-registry.service';
import { SurgeryService } from '../surgery/surgery.service';
import {
  CreateInventoryItemDto,
  InventoryCountDto,
  InventoryMovementDto,
  QueryInventoryDto,
  UpdateInventoryItemDto,
  UpdateInventoryLotDto,
} from './dto/inventory.dto';
import {
  count,
  expiryHorizon,
  expirySoonSql,
  expiryState,
  fefo,
  identityKey,
  inventorySearchKey,
  itemSearchText,
  LotChange,
  LotLevel,
  nearestExpiry,
  normalizeLot,
  parseExpiry,
  receive,
  reorderSql,
  stockState,
  take,
} from './inventory-stock';
import { AuditService } from '../../application/services/audit.service';
import { AppException } from '../../application/errors/app.exception';
import {
  ErrorCode,
  extractImplantBrand,
  InventoryCategory,
  InventoryMovementKind,
  InventoryUnit,
  JalaliDate,
  LAB_TOOTH_NUMBERS,
  SurgeryKind,
  toLatinDigits,
} from '../../domain';

/**
 * Months from an implant to its prosthesis — the surgery list's own default
 * for an implant, so a row written from the stock is due like one typed there.
 */
const PROSTHESIS_AFTER_MONTHS = 3;

/**
 * The FDI tooth numbers in what the stock was told ("36", "36 37"). Anything
 * else typed there is not a tooth the chart can hold, and stays only as the
 * written phrase on the row.
 */
function toothNumbers(written: string): number[] {
  return (written.match(/\d+/g) ?? [])
    .map(Number)
    .filter((n) => LAB_TOOTH_NUMBERS.includes(n));
}

/**
 * Whether a use of the item names its patient, and must: an implant or a
 * membrane, placed in one patient, and an item sold to one. Anything else —
 * bone powder among it — names nobody.
 */
function namesPatient(item: InventoryItem): boolean {
  return usedPerPatient(item.category, item.name) || item.soldToPatients;
}

/** Enough of an item's stock card for the screen; older lines stay in the table. */
const HISTORY_LIMIT = 100;

/**
 * Shelf order: by category as declared, then brand — the workbook kept a
 * sheet per implant system — then name and size, in natural order (see the
 * `fa_natural` collation in the Inventory migration). A size is ordered by
 * its leading number first, so 4.5x8 follows 4x12 as diameters do, and the
 * rest is compared without the spaces some rows have and others lack.
 */
const SHELF_ORDER = [
  'i.category',
  'i."brand" COLLATE "fa_natural"',
  'i."name" COLLATE "fa_natural"',
  `CAST(substring(i."spec" from '^\\s*([0-9]+(?:\\.[0-9]+)?)') AS numeric)`,
  `regexp_replace(i."spec", '\\s', '', 'g') COLLATE "fa_natural"`,
] as const;

/**
 * The clinic's stock. Items are edited here; their quantities move only
 * through a movement — {@link move}, or a shelf counted at once with
 * {@link count} — which locks the item, works out which batches change by the
 * rules in `inventory-stock.ts`, and writes one stock card line per batch in
 * the same transaction. The card is the stock's audit trail, so a movement
 * writes no separate audit row; edits, archiving and restoring do.
 */
@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(InventoryItem)
    private readonly items: Repository<InventoryItem>,
    private readonly audit: AuditService,
    private readonly surgery: SurgeryService,
    private readonly implantRegistry: ImplantRegistryService,
  ) {}

  async list(dto: QueryInventoryDto): Promise<unknown[]> {
    const qb = this.items.createQueryBuilder('i');
    const key = inventorySearchKey(dto.q);
    if (key) {
      for (const [n, word] of key.split(' ').entries()) {
        qb.andWhere(`i."searchText" LIKE :w${n}`, { [`w${n}`]: `%${word}%` });
      }
    }
    if (dto.category) {
      qb.andWhere('i.category = :category', { category: dto.category });
    }
    if (dto.archivedOnly) {
      qb.withDeleted().andWhere('i."deletedAt" IS NOT NULL');
    }
    switch (dto.filter) {
      case 'reorder':
        qb.andWhere(reorderSql('i'));
        break;
      case 'out':
        qb.andWhere('i.quantity = 0');
        break;
      case 'expiry':
        qb.andWhere(expirySoonSql('i', ':horizon'), {
          horizon: expiryHorizon(),
        });
        // Soonest first: what to use up, or throw away, next.
        qb.orderBy('i."expiresOn"', 'ASC');
        break;
    }
    for (const column of SHELF_ORDER) {
      qb.addOrderBy(column, 'ASC', 'NULLS FIRST');
    }
    qb.addOrderBy('i.id', 'ASC');

    const now = new Date();
    return (await qb.getMany()).map((i) => this.toResponse(i, now));
  }

  /**
   * Brands to offer as a brand is typed: the catalogue's, as it spells them
   * with the other ways each is written — «دنت» finds Dentium — and any other
   * brand already on the shelves.
   */
  async brands(): Promise<Array<{ name: string; spellings: string[] }>> {
    const rows = await this.items
      .createQueryBuilder('i')
      .select('DISTINCT i.brand', 'brand')
      .where('i.brand IS NOT NULL')
      .getRawMany<{ brand: string }>();
    const listed = new Set(BRANDS.map((b) => b.name));
    return [
      ...BRANDS.map((b) => ({ name: b.name, spellings: [...b.aliases] })),
      ...rows
        .filter((r) => !listed.has(r.brand))
        .map((r) => ({ name: r.brand, spellings: [] })),
    ].sort((a, b) => a.name.localeCompare(b.name, 'fa'));
  }

  /** Who deliveries have come from, latest first: what the delivery form suggests. */
  async suppliers(): Promise<string[]> {
    const rows = await this.items.query<Array<{ supplier: string }>>(
      `SELECT m.supplier
         FROM inventory_movements m
        WHERE m.supplier IS NOT NULL
        GROUP BY m.supplier
        ORDER BY max(m."createdAt") DESC`,
    );
    return rows.map((r) => r.supplier);
  }

  /**
   * One item, its batches on the shelf first-expiring first, and its stock
   * card newest first. Read through `manager` to see it as a transaction
   * still holding the item's lock does.
   */
  async findOne(
    id: string,
    manager: EntityManager = this.items.manager,
  ): Promise<unknown> {
    const item = await manager
      .getRepository(InventoryItem)
      .findOne({ where: { id }, withDeleted: true });
    if (!item) throw AppException.notFound(ErrorCode.InventoryItemNotFound);
    const lots = await loadLots(manager, id);
    const movements = await manager.query<
      Array<
        InventoryMovement & {
          fullName: string | null;
          account: string | null;
          lotNumber: string | null;
          fileNo: string | null;
          firstName: string | null;
          lastName: string | null;
        }
      >
    >(
      `SELECT m.*, u."fullName", u.username AS account, l."lotNumber",
              p."fileNo", p."firstName", p."lastName"
         FROM inventory_movements m
         LEFT JOIN users u ON u.id = m."userId"
         LEFT JOIN inventory_lots l ON l.id = m."lotId"
         LEFT JOIN patients p ON p.id = m."patientId"
        WHERE m."itemId" = $1
        ORDER BY m.seq DESC
        LIMIT ${HISTORY_LIMIT}`,
      [id],
    );
    const now = new Date();
    return {
      ...this.toResponse(item, now),
      lots: fefo(lots)
        .filter((l) => l.quantity > 0)
        .map((l) => ({
          id: l.id,
          lotNumber: l.lotNumber,
          expiry: l.expiryText,
          expiryState: expiryState(l.expiresOn, l.quantity, now),
          quantity: l.quantity,
        })),
      movements: movements.map((m) => ({
        id: m.id,
        kind: m.kind,
        change: m.change,
        quantityAfter: m.quantityAfter,
        lotNumber: m.lotNumber,
        expiry: m.expiryText,
        patient:
          m.patientId && m.fileNo
            ? {
                id: m.patientId,
                fileNo: m.fileNo,
                fullName: `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim(),
              }
            : null,
        unitPrice: m.unitPrice,
        supplier: m.supplier,
        note: m.note,
        by: m.fullName?.trim() || m.account || m.username,
        at: formatJalali(new Date(m.createdAt), 'yyyy/MM/dd HH:mm'),
      })),
    };
  }

  /**
   * What a patient bought, newest first: one row per sale, however many
   * batches it came out of, since the lines of one movement share `createdAt`.
   */
  async soldTo(patientId: string): Promise<unknown[]> {
    const rows = await this.items.query<
      Array<{
        name: string;
        brand: string | null;
        spec: string | null;
        unit: InventoryUnit;
        unitPrice: number | null;
        quantity: number;
        at: Date;
      }>
    >(
      `SELECT i.name, i.brand, i.spec, i.unit, m."unitPrice",
              (-sum(m.change))::int AS quantity, m."createdAt" AS at
         FROM inventory_movements m
         JOIN inventory_items i ON i.id = m."itemId"
        WHERE m."patientId" = $1
          AND m.kind = $2
          AND (i."soldToPatients" OR m."unitPrice" IS NOT NULL)
        GROUP BY i.id, m."createdAt", m."unitPrice"
        ORDER BY m."createdAt" DESC
        LIMIT ${HISTORY_LIMIT}`,
      [patientId, InventoryMovementKind.Use],
    );
    return rows.map((r) => ({
      name: [r.name, r.brand, r.spec].filter(Boolean).join(' · '),
      unit: r.unit,
      quantity: r.quantity,
      unitPrice: r.unitPrice,
      at: formatJalali(new Date(r.at), 'yyyy/MM/dd'),
    }));
  }

  async create(
    dto: CreateInventoryItemDto,
    userId: string | null,
  ): Promise<unknown> {
    const id = await this.items.manager.transaction(async (manager) => {
      const items = manager.getRepository(InventoryItem);
      const item = items.create({
        unit: InventoryUnit.Piece,
        quantity: 0,
        minQuantity: null,
        expiresOn: null,
        expiryText: null,
        soldToPatients: false,
      });
      this.assign(item, dto);
      if (
        dto.quantity &&
        TRACEABLE.has(item.category) &&
        (!normalizeLot(dto.lotNumber) || !parseExpiry(dto.expiry))
      ) {
        throw AppException.badRequest(ErrorCode.InventoryLotRequired);
      }
      await this.refuseDuplicate(manager, item);
      const saved = await items.save(item);
      // What is on the shelf opens the first batch, as the item's first
      // count, so its stock card adds up from the very first line.
      if (dto.quantity) {
        const opening = receive([], {
          quantity: dto.quantity,
          lotNumber: dto.lotNumber,
          expiry: parseExpiry(dto.expiry),
        });
        await writeMovement(
          manager,
          saved,
          InventoryMovementKind.Count,
          [opening],
          {
            userId,
          },
        );
      }
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'inventory_item',
          entityId: saved.id,
          changes: { ...dto },
        },
        manager,
      );
      return saved.id;
    });
    return this.findOne(id);
  }

  async update(
    id: string,
    { expectedVersion, ...dto }: UpdateInventoryItemDto,
    userId: string | null,
  ): Promise<unknown> {
    await this.items.manager.transaction(async (manager) => {
      const items = manager.getRepository(InventoryItem);
      const item = await this.lock(manager, id);
      if (item.version !== expectedVersion) {
        throw AppException.conflict(ErrorCode.InventoryItemModified);
      }
      this.assign(item, dto);
      await this.refuseDuplicate(manager, item);
      await items.save(item);
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'inventory_item',
          entityId: id,
          changes: { ...dto },
        },
        manager,
      );
    });
    return this.findOne(id);
  }

  /**
   * A delivery, a use, a discard or a count. Needs no version: a delivery
   * adds to whatever is there, and a count is what is on the shelf now. The
   * lock makes two at once queue rather than both read the same batches.
   *
   * The answer is read before the lock goes, so the version it carries — the
   * one its Undo is checked against — is this movement's own: read after the
   * commit, a colleague's movement in between would lend it theirs, and this
   * Undo would take back their work.
   */
  async move(
    id: string,
    dto: InventoryMovementDto,
    userId: string | null,
  ): Promise<unknown> {
    return this.items.manager.transaction(async (manager) => {
      const item = await this.lock(manager, id);
      // An implant, a membrane or an item sold to a patient goes to one
      // patient, named on the use; an implant also into their implant file,
      // by the tooth it goes into.
      if (dto.kind === InventoryMovementKind.Use) {
        if (namesPatient(item) && !dto.patientId && !dto.patientFileNo) {
          throw AppException.badRequest(ErrorCode.InventoryPatientRequired);
        }
        // A sale goes at the item's price on the tariff list unless it says
        // otherwise, and a sale with neither is refused: the price is set on
        // the tariff page, not at the shelf.
        if (item.soldToPatients) {
          dto.unitPrice ??= item.salePrice;
          if (dto.unitPrice === null) {
            throw AppException.badRequest(ErrorCode.InventoryPriceRequired);
          }
        }
        if (item.category === InventoryCategory.Implant) {
          const teeth = toothNumbers(toLatinDigits(dto.tooth ?? ''));
          if (!teeth.length) {
            throw AppException.badRequest(ErrorCode.InventoryToothRequired);
          }
          // One implant into one tooth; the day's others are uses of their own.
          if (teeth.length > 1 || dto.quantity !== 1) {
            throw AppException.badRequest(ErrorCode.InventoryImplantOneTooth);
          }
        }
      }
      const lots = await loadLots(manager, id);
      let changes: LotChange<InventoryLot | LotLevel>[];
      switch (dto.kind) {
        case InventoryMovementKind.Receive:
          if (
            TRACEABLE.has(item.category) &&
            (!normalizeLot(dto.lotNumber) || !parseExpiry(dto.expiry))
          ) {
            throw AppException.badRequest(ErrorCode.InventoryLotRequired);
          }
          changes = [
            receive(lots, {
              quantity: dto.quantity,
              lotNumber: dto.lotNumber,
              expiry: parseExpiry(dto.expiry),
            }),
          ];
          break;
        case InventoryMovementKind.Use:
        case InventoryMovementKind.Discard:
          changes = take(lots, dto.quantity, dto.lotId);
          if (dto.kind === InventoryMovementKind.Use && !dto.lotId) {
            this.refuseExpiredUse(item, changes);
          }
          break;
        case InventoryMovementKind.Count:
          changes = count(lots, dto.quantity);
          this.refuseUntracedCount(item, changes);
          break;
      }
      const patientId =
        dto.kind !== InventoryMovementKind.Use
          ? null
          : dto.patientId
            ? await this.patientById(manager, dto.patientId)
            : dto.patientFileNo
              ? await this.patientByFile(manager, dto.patientFileNo)
              : null;
      // An implant's use keeps the teeth it went into, as the chart numbers them.
      const teeth =
        dto.kind === InventoryMovementKind.Use &&
        item.category === InventoryCategory.Implant
          ? toothNumbers(toLatinDigits(dto.tooth ?? '')).join(' ')
          : null;
      const lines = await writeMovement(manager, item, dto.kind, changes, {
        userId,
        note: dto.note,
        patientId,
        tooth: teeth,
        unitPrice: dto.unitPrice,
        supplier: dto.supplier,
      });
      if (patientId && teeth) {
        await this.placeImplants(
          manager,
          item,
          lines,
          patientId,
          teeth,
          userId,
        );
      }
      return this.findOne(id, manager);
    });
  }

  /**
   * Take back the last movement on an item — a wrong button or a mistyped
   * number, put right the moment it is seen. Only while nothing else has
   * touched the item since (`expectedVersion`), so it can never take back
   * someone else's work. Its lines leave the stock card, its batches go back
   * to what they held — a batch it opened goes with it — and an audit row
   * keeps what was taken back.
   */
  async undo(
    id: string,
    expectedVersion: number,
    userId: string | null,
  ): Promise<unknown> {
    await this.items.manager.transaction(async (manager) => {
      const item = await this.lock(manager, id);
      if (item.version !== expectedVersion) {
        throw AppException.conflict(ErrorCode.InventoryItemModified);
      }
      const movements = manager.getRepository(InventoryMovement);
      // One movement is every line written in its transaction, which share
      // `createdAt` to the microsecond — compared in SQL, since a JS date
      // keeps only milliseconds.
      const rows = await manager.query<Array<{ id: string }>>(
        `SELECT id FROM inventory_movements
          WHERE "itemId" = $1
            AND "createdAt" = (SELECT "createdAt" FROM inventory_movements
                                WHERE "itemId" = $1 ORDER BY seq DESC LIMIT 1)`,
        [id],
      );
      if (!rows.length) {
        throw AppException.conflict(ErrorCode.InventoryNothingToUndo);
      }
      const lines = await movements.findBy({ id: In(rows.map((r) => r.id)) });
      const lots = manager.getRepository(InventoryLot);
      // Read before an emptied batch goes below: the audit names its LOT.
      const lotNumbers = new Map<string, string | null>();
      for (const line of lines) {
        if (!line.lotId) continue;
        const lot = await lots.findOneBy({ id: line.lotId });
        if (!lot) continue;
        lotNumbers.set(line.id, lot.lotNumber);
        lot.quantity -= line.change;
        const elsewhere = await movements.exists({
          where: { lotId: lot.id, id: Not(In(lines.map((l) => l.id))) },
        });
        if (lot.quantity === 0 && !elsewhere) await lots.delete(lot.id);
        else await lots.save(lot);
      }
      // An implant handed to a patient is filed under the day's surgery row:
      // its teeth leave it, and the row goes too once no implant stands on it.
      const withdrawn = await this.surgery.withdrawStockRows(
        manager,
        lines,
        userId,
      );
      await movements.delete(lines.map((l) => l.id));
      const after = await loadLots(manager, id);
      await manager.getRepository(InventoryItem).update(id, {
        quantity: after.reduce((n, l) => n + l.quantity, 0),
        ...nearestExpiry(after),
        version: () => '"version" + 1',
      });
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'inventory_item',
          entityId: id,
          // The lines themselves are deleted, so this is what is left of
          // them: which box went to whom, by whom and when, as they said it.
          changes: {
            undone: lines.map((l) => ({
              id: l.id,
              kind: l.kind,
              change: l.change,
              lotId: l.lotId,
              lotNumber: lotNumbers.get(l.id) ?? null,
              expiry: l.expiryText,
              patientId: l.patientId,
              tooth: l.tooth,
              unitPrice: l.unitPrice,
              supplier: l.supplier,
              note: l.note,
              surgeryId: l.surgeryId,
              userId: l.userId,
              username: l.username,
              createdAt: l.createdAt,
            })),
            ...(withdrawn ? { surgeryRowsWithdrawn: withdrawn } : {}),
          },
        },
        manager,
      );
    });
    return this.findOne(id);
  }

  /**
   * A shelf counted at once: each line's count corrects its batches as a
   * single count would, and its reorder level is set alongside — the moment
   * someone is looking at the shelf is when the level is best judged. One
   * transaction: a stocktake is saved whole or not at all.
   */
  async count(
    dto: InventoryCountDto,
    userId: string | null,
  ): Promise<{ counted: number; minimums: number }> {
    return this.items.manager.transaction(async (manager) => {
      let counted = 0;
      let minimums = 0;
      // Locked in one order, so two stocktakes overlapping cannot deadlock.
      const lines = [...dto.lines].sort((a, b) => a.id.localeCompare(b.id));
      for (const line of lines) {
        const item = await this.lock(manager, line.id);
        if (
          line.expectedVersion !== undefined &&
          item.version !== line.expectedVersion
        ) {
          throw AppException.conflict(ErrorCode.InventoryItemModified);
        }
        if (line.quantity !== undefined && line.quantity !== item.quantity) {
          const lots = await loadLots(manager, item.id);
          const changes = count(lots, line.quantity);
          this.refuseUntracedCount(item, changes);
          await writeMovement(
            manager,
            item,
            InventoryMovementKind.Count,
            changes,
            { userId },
          );
          counted++;
        }
        const minQuantity = line.minQuantity;
        if (minQuantity !== undefined && minQuantity !== item.minQuantity) {
          await manager.getRepository(InventoryItem).update(item.id, {
            minQuantity,
            version: () => '"version" + 1',
          });
          await this.audit.recordRequired(
            {
              userId,
              action: 'update',
              entity: 'inventory_item',
              entityId: item.id,
              changes: { minQuantity },
            },
            manager,
          );
          minimums++;
        }
      }
      return { counted, minimums };
    });
  }

  /**
   * Put right what a batch's packs say — a lot number or an expiry typed
   * wrong on delivery. Its quantity is not touched: that moves by a movement.
   *
   * On an implant, graft or membrane, what the packs say can be corrected but
   * not wiped: a batch with no lot cannot be recalled, and one with no expiry
   * drops out of the expiry warnings while it is still on the shelf. A batch
   * the workbook brought in without one can still be filled in a field at a
   * time.
   */
  async updateLot(
    itemId: string,
    lotId: string,
    dto: UpdateInventoryLotDto,
    userId: string | null,
  ): Promise<unknown> {
    await this.items.manager.transaction(async (manager) => {
      const item = await this.lock(manager, itemId);
      const lots = await loadLots(manager, itemId);
      const lot = lots.find((l) => l.id === lotId);
      if (!lot) throw AppException.notFound(ErrorCode.InventoryLotNotFound);
      const had = { lotNumber: lot.lotNumber, expiry: lot.expiryText };
      if (dto.lotNumber !== undefined)
        lot.lotNumber = normalizeLot(dto.lotNumber);
      if (dto.expiry !== undefined) {
        const expiry = parseExpiry(dto.expiry);
        lot.expiresOn = expiry?.date ?? null;
        lot.expiryText = expiry?.text ?? null;
      }
      if (
        TRACEABLE.has(item.category) &&
        ((had.lotNumber && !lot.lotNumber) || (had.expiry && !lot.expiryText))
      ) {
        throw AppException.badRequest(ErrorCode.InventoryLotRequired);
      }
      const clash = lots.some(
        (l) =>
          l.id !== lot.id &&
          l.lotNumber === lot.lotNumber &&
          l.expiryText === lot.expiryText,
      );
      if (clash) throw AppException.conflict(ErrorCode.InventoryLotExists);
      await manager.getRepository(InventoryLot).save(lot);
      await manager.getRepository(InventoryItem).update(item.id, {
        ...nearestExpiry(lots),
        version: () => '"version" + 1',
      });
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'inventory_item',
          entityId: item.id,
          changes: {
            lot: {
              id: lot.id,
              lotNumber: lot.lotNumber,
              expiry: lot.expiryText,
            },
          },
        },
        manager,
      );
    });
    return this.findOne(itemId);
  }

  async archive(id: string, userId: string | null): Promise<void> {
    await this.items.manager.transaction(async (manager) => {
      const items = manager.getRepository(InventoryItem);
      const item = await items.findOne({ where: { id } });
      if (!item) throw AppException.notFound(ErrorCode.InventoryItemNotFound);
      await items.softDelete(id);
      await this.audit.recordRequired(
        {
          userId,
          action: 'delete',
          entity: 'inventory_item',
          entityId: id,
          changes: { name: item.name, quantity: item.quantity },
        },
        manager,
      );
    });
  }

  async restore(id: string, userId: string | null): Promise<unknown> {
    await this.items.manager.transaction(async (manager) => {
      const items = manager.getRepository(InventoryItem);
      const item = await items.findOne({ where: { id }, withDeleted: true });
      if (!item) throw AppException.notFound(ErrorCode.InventoryItemNotFound);
      // Re-added under the same name while archived: restoring would split its stock.
      await this.refuseDuplicate(manager, item);
      await items.restore(id);
      await this.audit.recordRequired(
        {
          userId,
          action: 'restore',
          entity: 'inventory_item',
          entityId: id,
          changes: { name: item.name },
        },
        manager,
      );
    });
    return this.findOne(id);
  }

  private async lock(
    manager: EntityManager,
    id: string,
  ): Promise<InventoryItem> {
    const item = await manager.getRepository(InventoryItem).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!item) throw AppException.notFound(ErrorCode.InventoryItemNotFound);
    return item;
  }

  /**
   * A use of an implant, graft or membrane left to go first-expiring first
   * would take a box past its date: refused, so an expired one only goes in
   * when someone picked that batch on purpose.
   */
  private refuseExpiredUse(
    item: InventoryItem,
    changes: LotChange<InventoryLot | LotLevel>[],
  ): void {
    if (!TRACEABLE.has(item.category)) return;
    const now = new Date();
    if (
      changes.some((c) => expiryState(c.lot.expiresOn, 1, now) === 'expired')
    ) {
      throw AppException.conflict(ErrorCode.InventoryLotExpired);
    }
  }

  /**
   * A count of implants, grafts or membranes that finds more than recorded
   * would have to guess the extra's batch: a new one with no lot, a box
   * nobody could trace, or the last to arrive, whose lot may not be the one
   * on the box. The extra comes in as a delivery instead, with the lot on
   * its box. A count that finds fewer still goes through.
   */
  private refuseUntracedCount(
    item: InventoryItem,
    changes: LotChange<InventoryLot | LotLevel>[],
  ): void {
    if (!TRACEABLE.has(item.category)) return;
    if (changes.some((c) => c.change > 0)) {
      throw AppException.badRequest(ErrorCode.InventoryCountUntraced, {
        id: item.id,
        name: [item.name, item.brand, item.spec].filter(Boolean).join(' · '),
      });
    }
  }

  /**
   * Implants handed to a patient go into the patient's implant file — the
   * one file they have, or a new one under the book's next number — as a
   * surgery dated today with the prosthesis due. The day's implants are one
   * surgery with one follow-up, so a second use that day joins the first's
   * row rather than writing another. Each stock card line names the row it
   * is filed under, and the row lists its implants from those lines — the
   * teeth, the box and its lot, what the use said — so an undo takes back
   * exactly its own.
   */
  private async placeImplants(
    manager: EntityManager,
    item: InventoryItem,
    lines: InventoryMovement[],
    patientId: string,
    teeth: string,
    userId: string | null,
  ): Promise<void> {
    const used = lines.filter((line) => line.change < 0);
    if (!used.length) return;
    const implantCase = await this.implantRegistry.fileFor(
      manager,
      patientId,
      userId,
    );
    const row = await this.surgery.placeFromStock(
      manager,
      {
        kind: SurgeryKind.Implant,
        implantCaseId: implantCase.id,
        patientId,
        recordedName: implantCase.recordedName,
        surgeryDate: JalaliDate.today().format(),
        teethFdi: toothNumbers(teeth),
        toothPosition: teeth,
        implantBrand: extractImplantBrand(item.brand) ?? item.brand,
        followUpMonths: PROSTHESIS_AFTER_MONTHS,
      },
      userId,
      used[0].id,
    );
    await manager
      .getRepository(InventoryMovement)
      .update({ id: In(used.map((line) => line.id)) }, { surgeryId: row.id });
  }

  /** The patient a use went into, picked by name. */
  private async patientById(
    manager: EntityManager,
    id: string,
  ): Promise<string> {
    const patient = await manager
      .getRepository(Patient)
      .findOne({ where: { id }, select: { id: true } });
    if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);
    return patient.id;
  }

  /** The patient a use went into, by the file number staff read off the chart. */
  private async patientByFile(
    manager: EntityManager,
    fileNo: string,
  ): Promise<string> {
    const patient = await manager
      .getRepository(Patient)
      .findOne({ where: { fileNo }, select: { id: true } });
    if (!patient) {
      throw AppException.notFound(ErrorCode.PatientNotFound, { fileNo });
    }
    return patient.id;
  }

  /** Apply the item's own fields and refresh what is derived from them. */
  private assign(
    item: InventoryItem,
    dto: Partial<CreateInventoryItemDto>,
  ): void {
    if (dto.category !== undefined) item.category = dto.category;
    if (dto.name !== undefined) item.name = dto.name;
    if (dto.brand !== undefined) item.brand = dto.brand ?? null;
    if (dto.spec !== undefined) item.spec = dto.spec ?? null;
    if (dto.unit !== undefined) item.unit = dto.unit;
    if (dto.minQuantity !== undefined) {
      item.minQuantity = dto.minQuantity ?? null;
    }
    if (dto.notes !== undefined) item.notes = dto.notes ?? null;
    if (dto.soldToPatients !== undefined) {
      item.soldToPatients = dto.soldToPatients;
    }
    if (
      dto.salePrice !== undefined &&
      (dto.salePrice ?? null) !== (item.salePrice ?? null)
    ) {
      item.salePrice = dto.salePrice ?? null;
      item.salePriceChangedAt = new Date();
    }
    // One spelling for a brand and one form for a size, however typed.
    item.brand = canonicalBrand(item.brand);
    item.spec = normalizeSpec(item.category, item.spec);
    item.identityKey = identityKey(item);
    item.searchText = itemSearchText(item);
  }

  private async refuseDuplicate(
    manager: EntityManager,
    item: InventoryItem,
  ): Promise<void> {
    const clash = await manager.getRepository(InventoryItem).findOne({
      where: {
        identityKey: item.identityKey,
        ...(item.id ? { id: Not(item.id) } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw AppException.conflict(ErrorCode.InventoryItemExists, {
        id: clash.id,
      });
    }
  }

  private toResponse(i: InventoryItem, now: Date): Record<string, unknown> {
    return {
      id: i.id,
      category: i.category,
      name: i.name,
      brand: i.brand,
      spec: i.spec,
      unit: i.unit,
      quantity: i.quantity,
      minQuantity: i.minQuantity,
      stockState: stockState(i.quantity, i.minQuantity),
      /** The first-expiring batch's, as printed on the pack. */
      expiry: i.expiryText,
      expiryState: expiryState(i.expiresOn, i.quantity, now),
      notes: i.notes,
      soldToPatients: i.soldToPatients,
      salePrice: i.salePrice,
      /** When the sale price last changed: how current it is on the tariff list. */
      salePriceChangedAt: i.salePriceChangedAt,
      /** A use must name its patient: an implant, a membrane, or an item sold to patients. */
      usedPerPatient: namesPatient(i),
      isArchived: i.deletedAt !== null,
      /** Optimistic-concurrency token; send back as `expectedVersion` on update. */
      version: i.version,
    };
  }
}
