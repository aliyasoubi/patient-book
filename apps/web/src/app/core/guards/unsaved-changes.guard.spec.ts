import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { AuthService } from '../services/auth.service';
import { unsavedChangesGuard } from './unsaved-changes.guard';

function leave(signedIn: boolean) {
  const open = vi.fn(() => ({ afterClosed: () => of(false) }));
  TestBed.configureTestingModule({
    providers: [
      provideTranslateService(),
      { provide: MatDialog, useValue: { open } },
      { provide: AuthService, useValue: { isAuthenticated: () => signedIn } },
    ],
  });
  const result = TestBed.runInInjectionContext(() =>
    unsavedChangesGuard(
      { hasUnsavedChanges: () => true },
      {} as ActivatedRouteSnapshot,
      {} as RouterStateSnapshot,
      {} as RouterStateSnapshot,
    ),
  );
  return { result, open };
}

describe('unsavedChangesGuard', () => {
  it('asks before a signed-in user leaves unsaved edits', () => {
    const { open } = leave(true);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('lets the form go without asking once the session has ended', () => {
    const { result, open } = leave(false);
    expect(result).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });
});
