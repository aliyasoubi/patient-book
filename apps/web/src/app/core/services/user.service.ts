import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../../environments/environment';
import type { UserAccount, UserRole } from '../models/common.model';

export interface UserInput {
  username: string;
  fullName: string;
  role: UserRole;
}

/** Staff accounts: an administrator's, top to bottom — the API refuses anyone else. */
@Injectable({ providedIn: 'root' })
export class UserService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/users`;

  list(): Observable<UserAccount[]> {
    return this.http.get<UserAccount[]>(this.base);
  }

  /** The account must pick its own password at its first sign-in. */
  create(input: UserInput & { password: string }): Observable<UserAccount> {
    return this.http.post<UserAccount>(this.base, input);
  }

  /** Switching an account off also signs it out everywhere. */
  update(
    id: string,
    changes: Partial<UserInput> & { isActive?: boolean },
  ): Observable<UserAccount> {
    return this.http.patch<UserAccount>(`${this.base}/${id}`, changes);
  }

  /** A password to hand over: it signs the account out everywhere and must be changed at sign-in. */
  resetPassword(id: string, newPassword: string): Observable<void> {
    return this.http.post<void>(`${this.base}/${id}/reset-password`, { newPassword });
  }
}
