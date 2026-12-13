import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PrintService } from './print';

@Component({
  selector: 'pb-test-sheet',
  standalone: true,
  template: `<h1>{{ title() }}</h1>`,
})
class TestSheet {
  readonly title = input('');
}

describe('PrintService', () => {
  const realFonts = Object.getOwnPropertyDescriptor(document, 'fonts');

  afterEach(() => {
    if (realFonts) Object.defineProperty(document, 'fonts', realFonts);
    else delete (document as { fonts?: unknown }).fonts;
    vi.restoreAllMocks();
  });

  it('loads the regular and the bold Persian face before opening the print dialog', async () => {
    const load = vi.fn((_font: string, _text?: string) => Promise.resolve([]));
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);

    await TestBed.inject(PrintService).print(TestSheet, { title: 'نامه' });

    expect(load.mock.calls.map(([font]) => font)).toEqual([
      '400 11pt Vazirmatn',
      '700 11pt Vazirmatn',
    ]);
    expect(print).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('afterprint'));
    expect(document.querySelector('.pb-print')).toBeNull();
  });
});
