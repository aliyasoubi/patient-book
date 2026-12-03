import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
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
});
