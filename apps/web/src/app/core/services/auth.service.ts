import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, catchError, finalize, map, of, tap } from 'rxjs';

import { ActiveSession, AuthSession, AuthUser, UserRole } from '../models/common.model';

/** A new authenticator secret to scan; nothing is stored until a code confirms it. */
export interface TotpSetup {
  secret: string;
  qrDataUrl: string;
  qrModules?: number;
}
import { environment } from '../../../environments/environment';

/** Who may do what. Mirrors the guards on the API — the server still enforces. */
const PERMISSIONS = {
  editPatients: ['admin', 'dentist', 'receptionist'],
  editSurgery: ['admin', 'dentist', 'receptionist'],
  /**
   * Medical history and patient/surgery notes: read-only at the front desk,
   * but for the medical history of a file being opened, which they ask for.
   */
  editClinicalNotes: ['admin', 'dentist'],
  /** The implant and orthodontic registers: create and correct entries. */
  editRegistry: ['admin', 'dentist', 'receptionist'],
  archivePatients: ['admin', 'dentist'],
  archiveSurgery: ['admin', 'dentist'],
  archiveRegistry: ['admin', 'dentist'],
  /** The appointment book: booking, moving and marking visits is front-desk work. */
  editAppointments: ['admin', 'dentist', 'receptionist'],
  /** The lab board and the lab catalogue, archive included: any staff role, nothing finer. */
  editLabs: ['admin', 'dentist', 'receptionist'],
  /** The stock: items, deliveries, use and counts. Any staff role, like the lab board. */
  editInventory: ['admin', 'dentist', 'receptionist'],
  /**
   * The price list, and what items sold to patients go for: the stock's
   * roles, since those prices are the stock's.
   */
  editTariffs: ['admin', 'dentist', 'receptionist'],
  /** The wording of an insurance letter draft: it certifies in the dentist's name. */
  editInsuranceLetters: ['admin', 'dentist'],
  /** Issuing one when a patient asks: front-desk work. */
  printInsuranceLetters: ['admin', 'dentist', 'receptionist'],
  /** Text messages to patients: seeing who is due, sending, leaving a number out. */
  sendSms: ['admin', 'dentist', 'receptionist'],
  /** Their wording: it goes out in the clinic's name. */
  editSmsTexts: ['admin', 'dentist'],
  /** The provider and its token, which spends the clinic's credit. */
  manageSms: ['admin'],
  manageUsers: ['admin'],
  viewHistory: ['admin', 'dentist'],
} as const satisfies Record<string, readonly UserRole[]>;

export type Permission = keyof typeof PERMISSIONS;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly _accessToken = signal<string | null>(null);
  private readonly _user = signal<AuthUser | null>(null);

  readonly user = this._user.asReadonly();
  readonly isAuthenticated = computed(() => this._user() !== null);
  readonly role = computed(() => this._user()?.role ?? null);

  /**
   * Whether the current user may perform an action. This drives what the UI
   * offers; it is a convenience, not a security boundary — the API re-checks
   * every request.
   */
  can(permission: Permission): boolean {
    const role = this.role();
    return role !== null && (PERMISSIONS[permission] as readonly string[]).includes(role);
  }

  /** Restore a browser session from the Secure HttpOnly refresh cookie. */
  restoreSession(): Observable<void> {
    return this.refresh().pipe(
      map(() => undefined),
      catchError(() => {
        this.clearSession(false);
        return of(undefined);
      }),
    );
  }

  /**
   * Sign in. An account with two-step sign-in answers ERR_TOTP_REQUIRED to
   * the password alone; the page then asks for the code and calls again.
   */
  login(username: string, password: string, code?: string): Observable<AuthSession> {
    return this.http
      .post<AuthSession>(
        `${environment.apiUrl}/auth/login`,
        { username, password, ...(code ? { code } : {}) },
        {
          withCredentials: true,
        },
      )
      .pipe(tap((session) => this.store(session)));
  }

  refresh(): Observable<AuthSession> {
    return this.http
      .post<AuthSession>(`${environment.apiUrl}/auth/refresh`, {}, { withCredentials: true })
      .pipe(tap((session) => this.store(session)));
  }

  changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return this.http.post<void>(
      `${environment.apiUrl}/auth/change-password`,
      {
        currentPassword,
        newPassword,
      },
      { withCredentials: true },
    );
  }

  totpSetup(): Observable<TotpSetup> {
    return this.http.post<TotpSetup>(`${environment.apiUrl}/auth/totp/setup`, {});
  }

  /** Turn two-step sign-in on; answers the recovery codes, shown this once. */
  totpEnable(secret: string, code: string): Observable<string[]> {
    return this.http
      .post<{ recoveryCodes: string[] }>(`${environment.apiUrl}/auth/totp/enable`, { secret, code })
      .pipe(
        map((r) => r.recoveryCodes),
        tap(() => this.patchUser({ totpEnabled: true })),
      );
  }

  totpDisable(password: string): Observable<void> {
    return this.http
      .post<void>(`${environment.apiUrl}/auth/totp/disable`, { password })
      .pipe(tap(() => this.patchUser({ totpEnabled: false })));
  }

  /** Where this account is signed in; an administrator's list has every account's. */
  sessions(): Observable<ActiveSession[]> {
    return this.http.get<ActiveSession[]>(`${environment.apiUrl}/auth/sessions`);
  }

  /** Sign one browser out; it stops at its next request. */
  endSession(id: string): Observable<void> {
    return this.http.delete<void>(`${environment.apiUrl}/auth/sessions/${id}`);
  }

  logout(redirect = true): void {
    this.http
      .post<void>(`${environment.apiUrl}/auth/logout`, {}, { withCredentials: true })
      .pipe(
        catchError(() => of(undefined)),
        finalize(() => this.clearSession(redirect)),
      )
      .subscribe();
  }

  get accessToken(): string | null {
    return this._accessToken();
  }

  /** Clear local authentication after a rejected refresh without another request. */
  expireSession(redirect = true): void {
    this.clearSession(redirect);
  }

  private patchUser(changes: Partial<AuthUser>): void {
    this._user.update((user) => (user ? { ...user, ...changes } : user));
  }

  private store(session: AuthSession): void {
    this._accessToken.set(session.accessToken);
    this._user.set(session.user);
  }

  private clearSession(redirect: boolean): void {
    this._accessToken.set(null);
    this._user.set(null);
    if (redirect) void this.router.navigate(['/login']);
  }
}
