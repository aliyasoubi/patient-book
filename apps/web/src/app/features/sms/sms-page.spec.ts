import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../shared/ui';
import type { SmsReminder, SmsSendResult, SmsSetup } from './data/sms.model';
import { SmsService } from './data/sms.service';
import { smsParts } from './sms-failure';
import { SmsPage } from './sms-page';

const setup = (over: Partial<SmsSetup> = {}): SmsSetup => ({
  configured: true,
  provider: 'kavenegar',
  line: '30001234',
  hasToken: true,
  clinicName: 'clinic',
  clinicPhone: '021',
  templates: [
    { id: 't1', kind: 'reminder', title: 'reminder', body: '{x}' },
    { id: 't2', kind: 'recall', title: 'check-up', body: '{x}' },
    { id: 't3', kind: 'recall', title: 'scaling', body: '{x}' },
  ],
  ...over,
});

const visit = (id: string, over: Partial<SmsReminder> = {}): SmsReminder => ({
  id,
  name: `patient ${id}`,
  patientId: id,
  fileNo: id,
  mobile: '09990000000',
  time: '10:30',
  dentist: null,
  status: null,
  failure: null,
  body: `body ${id}`,
  ...over,
});

const recall = (id: string) => ({
  id,
  name: `patient ${id}`,
  fileNo: id,
  mobile: '09990000000',
  lastSeen: '1404/01/01',
  body: `body ${id}`,
});

const result = (over: Partial<SmsSendResult> = {}): SmsSendResult => ({
  sent: 0,
  failed: 0,
  unknown: 0,
  failure: null,
  ...over,
});

function open(
  options: { setup?: SmsSetup; rows?: SmsReminder[]; can?: boolean; confirm?: boolean } = {},
) {
  let rows = options.rows ?? [];
  const api = {
    setup: vi.fn(() => of(options.setup ?? setup())),
    reminders: vi.fn(() => of({ day: '1405/10/06', rows })),
    sendReminders: vi.fn((_ids: string[]) => of(result({ sent: 1 }))),
    recalls: vi.fn(() => of({ more: false, rows: [recall('a'), recall('b')] })),
    sendRecalls: vi.fn((_ids: string[], _months: number, _text: string) => of(result({ sent: 1 }))),
    messages: vi.fn(() => of([])),
    optOut: vi.fn(() => of(undefined)),
  };
  const dialog = { open: vi.fn(() => ({ afterClosed: () => of(options.confirm ?? true) })) };
  const toast = { success: vi.fn(() => ({ onAction: () => of() })), error: vi.fn() };
  TestBed.configureTestingModule({
    imports: [SmsPage],
    providers: [
      provideRouter([]),
      provideTranslateService(),
      { provide: SmsService, useValue: api },
      { provide: MatDialog, useValue: dialog },
      { provide: ToastService, useValue: toast },
      { provide: AuthService, useValue: { can: () => options.can ?? true } },
    ],
  });
  const fixture = TestBed.createComponent(SmsPage);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return {
    api,
    dialog,
    el,
    setRows: (next: SmsReminder[]) => (rows = next),
    boxes: () => [...el.querySelectorAll<HTMLInputElement>('.row input[type=checkbox]')],
    send: () => {
      el.querySelector<HTMLButtonElement>('aside .send button')!.click();
      fixture.detectChanges();
    },
    sendButton: () => el.querySelector<HTMLButtonElement>('aside .send button')!,
    show: (tab: string) => {
      (fixture.componentInstance as unknown as { show(t: string): void }).show(tab);
      fixture.detectChanges();
    },
    detect: () => fixture.detectChanges(),
  };
}

describe('SmsPage', () => {
  it('ticks everyone still to be reminded, and offers no box for the rest', () => {
    const page = open({
      rows: [
        visit('new'),
        visit('gone', { status: 'sent' }),
        visit('unsure', { status: 'unknown', failure: 'no_answer' }),
        visit('nophone', { mobile: null }),
        visit('credit', { status: 'failed', failure: 'credit' }),
        visit('dead', { status: 'failed', failure: 'number' }),
      ],
    });
    expect(page.boxes().map((b) => b.checked)).toEqual([true, true, false]);
    page.send();
    expect(page.api.sendReminders).toHaveBeenCalledWith(['new', 'credit']);
  });

  it('keeps those that failed ticked, and says why', () => {
    const page = open({ rows: [visit('a'), visit('b')] });
    page.api.sendReminders.mockReturnValue(of(result({ sent: 1, failed: 1, failure: 'credit' })));
    page.setRows([
      visit('a', { status: 'sent' }),
      visit('b', { status: 'failed', failure: 'credit' }),
    ]);
    page.send();
    expect(page.el.querySelector('[role=alert]')?.textContent).toContain('sms.problem');
    expect(page.boxes().map((b) => b.checked)).toEqual([true]);
  });

  it('sends nothing before a provider is connected', () => {
    const page = open({ setup: setup({ configured: false }), rows: [visit('a')] });
    expect(page.sendButton().disabled).toBe(true);
    expect(page.el.textContent).toContain('sms.notConfigured');
  });

  it('invites only who is ticked, with the text shown, and only once confirmed', () => {
    const page = open({ confirm: false });
    page.show('recall');
    expect(page.boxes().map((b) => b.checked)).toEqual([false, false]);
    expect(page.sendButton().disabled).toBe(true);

    page.boxes()[1].click();
    page.detect();
    expect(page.el.querySelector('.aside__text')?.textContent).toBe('body b');
    // Another wording keeps the choice of patients.
    [...page.el.querySelectorAll<HTMLButtonElement>('aside .chip')][1].click();
    page.detect();
    expect(page.api.recalls).toHaveBeenLastCalledWith(12, 't3');
    expect(page.boxes().map((b) => b.checked)).toEqual([false, true]);

    page.send();
    expect(page.dialog.open).toHaveBeenCalledTimes(1);
    expect(page.api.sendRecalls).not.toHaveBeenCalled();
    page.dialog.open.mockReturnValue({ afterClosed: () => of(true) });
    page.send();
    expect(page.api.sendRecalls).toHaveBeenCalledWith(['b'], 12, 't3');
  });
});

describe('smsParts', () => {
  it('counts as the providers charge', () => {
    expect(smsParts('ا'.repeat(70))).toBe(1);
    expect(smsParts('ا'.repeat(71))).toBe(2);
    expect(smsParts('ا'.repeat(134))).toBe(2);
    expect(smsParts('ا'.repeat(135))).toBe(3);
  });
});
