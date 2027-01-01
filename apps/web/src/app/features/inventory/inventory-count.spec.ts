import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import type { InventoryItem } from '../../core/models/common.model';
import { InventoryService } from '../../core/services/inventory.service';
import { InventoryCount } from './inventory-count';

const item = (id: string, name: string): InventoryItem =>
  ({ id, name, brand: null, spec: null, quantity: 3, minQuantity: null }) as InventoryItem;

describe('InventoryCount', () => {
  it('keeps the shelf picked last when the one before it answers late', () => {
    const shelves = new Map<string, Subject<InventoryItem[]>>();
    TestBed.configureTestingModule({
      imports: [InventoryCount],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        {
          provide: InventoryService,
          useValue: {
            list: ({ category }: { category: string }) => {
              const shelf = new Subject<InventoryItem[]>();
              shelves.set(category, shelf);
              return shelf;
            },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(InventoryCount);
    fixture.detectChanges();
    const sheet = fixture.componentInstance as unknown as {
      categoryControl: { setValue(value: string): void };
    };

    // Implants still on their way when someone switches to anaesthetics.
    sheet.categoryControl.setValue('anesthesia');
    shelves.get('anesthesia')!.next([item('b', 'Lidocaine')]);
    shelves.get('implant')!.next([item('a', 'Implant 4x10')]);
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Lidocaine');
    expect(text).not.toContain('Implant 4x10');
  });

  it('sends a counted shelf once, however often Save is pressed before it reloads', () => {
    const shelves: Subject<InventoryItem[]>[] = [];
    const count = vi.fn(() => of({ counted: 1, minimums: 0 }));
    TestBed.configureTestingModule({
      imports: [InventoryCount],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        {
          provide: InventoryService,
          useValue: {
            list: () => {
              const shelf = new Subject<InventoryItem[]>();
              shelves.push(shelf);
              return shelf;
            },
            count,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(InventoryCount);
    fixture.detectChanges();
    shelves[0].next([item('a', 'Implant 4x10')]);
    fixture.detectChanges();
    const sheet = fixture.componentInstance as unknown as {
      form: { controls: Record<string, { controls: { counted: { setValue(v: string): void } } }> };
      save(): void;
    };
    const countAs = (value: string) => sheet.form.controls['a'].controls.counted.setValue(value);

    countAs('5');
    sheet.save();
    sheet.save();
    expect(count).toHaveBeenCalledTimes(1);

    // Once the shelf is back, the next count goes through.
    shelves[1].next([{ ...item('a', 'Implant 4x10'), quantity: 5 }]);
    countAs('6');
    sheet.save();
    expect(count).toHaveBeenCalledTimes(2);
  });

  /** A sheet with both items counted, refused as Lidocaine moved meanwhile, and read again. */
  const refusedSheet = () => {
    const shelves: Subject<InventoryItem[]>[] = [];
    const count = vi
      .fn()
      .mockReturnValueOnce(
        throwError(
          () =>
            new HttpErrorResponse({ status: 409, error: { code: 'ERR_INVENTORY_ITEM_MODIFIED' } }),
        ),
      )
      .mockReturnValue(of({ counted: 2, minimums: 0 }));
    TestBed.configureTestingModule({
      imports: [InventoryCount],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        {
          provide: InventoryService,
          useValue: {
            list: () => {
              const shelf = new Subject<InventoryItem[]>();
              shelves.push(shelf);
              return shelf;
            },
            count,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(InventoryCount);
    fixture.detectChanges();
    const shelf = (lidocaine: number, version: number) => [
      { ...item('a', 'Implant 4x10'), version: 1 },
      { ...item('b', 'Lidocaine'), quantity: lidocaine, version },
    ];
    shelves[0].next(shelf(3, 1));
    fixture.detectChanges();
    const sheet = fixture.componentInstance as unknown as {
      form: { controls: Record<string, { controls: { counted: { setValue(v: string): void } } }> };
      save(): void;
    };
    const countAs = (id: string, value: string) =>
      sheet.form.controls[id].controls.counted.setValue(value);
    countAs('a', '5');
    countAs('b', '2');
    sheet.save();

    // Four more came in while the shelf was being counted.
    shelves[1].next(shelf(7, 2));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    return { shelves, count, fixture, shelf, sheet, countAs, root };
  };

  it('asks again only for what moved while the shelf was counted, at the top of the sheet', () => {
    const { shelves, count, fixture, shelf, sheet, countAs, root } = refusedSheet();
    expect(root.querySelector('pb-banner[role=alert]')).not.toBeNull();
    const rows = [...root.querySelectorAll('.sheet__row')];
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual([
      'Lidocaine',
      'Implant 4x10',
    ]);
    expect(rows.map((row) => row.classList.contains('sheet__row--stale'))).toEqual([true, false]);

    // Saved without counting it again: the rest goes, and it is still asked for.
    sheet.save();
    expect(count).toHaveBeenLastCalledWith([{ id: 'a', expectedVersion: 1, quantity: 5 }]);
    shelves[2].next([{ ...item('a', 'Implant 4x10'), quantity: 5, version: 2 }, shelf(7, 2)[1]]);
    fixture.detectChanges();
    expect(root.querySelector('pb-banner[role=alert]')).not.toBeNull();
    expect(root.querySelector('.sheet__row--stale strong')?.textContent).toBe('Lidocaine');

    // Counted again, there is nothing left to ask for.
    countAs('b', '6');
    sheet.save();
    expect(count).toHaveBeenLastCalledWith([{ id: 'b', expectedVersion: 2, quantity: 6 }]);
    shelves[3].next(shelf(6, 3));
    fixture.detectChanges();
    expect(root.querySelector('pb-banner[role=alert]')).toBeNull();
  });

  it('sends the count kept and the one made again together', () => {
    const { count, sheet, countAs } = refusedSheet();
    // The other count is still there, and both go against the shelf as it is now.
    countAs('b', '6');
    sheet.save();
    expect(count).toHaveBeenLastCalledWith([
      { id: 'b', expectedVersion: 2, quantity: 6 },
      { id: 'a', expectedVersion: 1, quantity: 5 },
    ]);
  });
});
