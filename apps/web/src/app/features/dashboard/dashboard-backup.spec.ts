import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { type Observable, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';

import { RegistryService } from '../../core/services/registry.service';
import type { BackupStatus } from '../../core/models/common.model';
import { DashboardBackup } from './dashboard-backup';

describe('DashboardBackup', () => {
  function render(status: Observable<BackupStatus>): HTMLElement {
    TestBed.configureTestingModule({
      imports: [DashboardBackup],
      providers: [
        provideTranslateService(),
        { provide: RegistryService, useValue: { backupStatus: () => status } },
      ],
    });
    const fixture = TestBed.createComponent(DashboardBackup);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const isOpen = (el: HTMLElement) => el.classList.contains('is-open');

  it('says the backup has stopped, and when the last good one was', () => {
    const el = render(of({ lastGoodAt: '2026-12-23T21:07:00Z', late: true }));
    expect(isOpen(el)).toBe(true);
    const banner = el.querySelector('pb-banner[role=alert]');
    expect(banner?.textContent).toContain('dashboard.backupLate');
    expect(banner?.textContent).toContain('dashboard.backupLateSince');
  });

  it('says so too when no backup was ever recorded', () => {
    const el = render(of({ lastGoodAt: null, late: true }));
    expect(el.textContent).toContain('dashboard.backupLateNever');
  });

  it('stays closed while backups are on time, or if the server cannot say', () => {
    const onTime = render(of({ lastGoodAt: '2026-12-24T21:07:00Z', late: false }));
    expect(isOpen(onTime)).toBe(false);
    expect(onTime.textContent?.trim()).toBe('');

    TestBed.resetTestingModule();
    const unreachable = render(throwError(() => new Error('down')));
    expect(isOpen(unreachable)).toBe(false);
  });
});
