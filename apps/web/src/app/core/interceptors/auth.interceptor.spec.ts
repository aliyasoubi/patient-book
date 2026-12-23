import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';

import type { AuthSession } from '../models/common.model';
import { AuthService } from '../services/auth.service';
import { authInterceptor } from './auth.interceptor';

const session = (accessToken: string) =>
  ({ accessToken, user: { id: 'u1', role: 'receptionist' } }) as unknown as AuthSession;

/** Signed in on a form, with an access token the server no longer takes. */
function setup() {
  const navigate = vi.fn(() => Promise.resolve(true));
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
      { provide: Router, useValue: { navigate } },
    ],
  });
  const http = TestBed.inject(HttpClient);
  const backend = TestBed.inject(HttpTestingController);
  const auth = TestBed.inject(AuthService);
  auth.login('desk', 'secret').subscribe();
  backend.expectOne('/api/auth/login').flush(session('old'));

  /** Save the form: refused for the old token, so the interceptor asks for a new one. */
  const save = () => {
    const failed = vi.fn();
    const saved = vi.fn();
    http.post('/api/patients', {}).subscribe({ next: saved, error: failed });
    backend
      .expectOne('/api/patients')
      .flush({ code: 'ERR_UNAUTHORIZED' }, { status: 401, statusText: 'Unauthorized' });
    return { saved, failed, refresh: backend.expectOne('/api/auth/refresh') };
  };
  return { backend, auth, navigate, save };
}

describe('authInterceptor, when the session cannot be renewed', () => {
  it('stays signed in, on the same page, when the server is out of reach', () => {
    const { auth, navigate, save } = setup();
    const { failed, refresh } = save();
    refresh.error(new ProgressEvent('error'));

    expect(failed).toHaveBeenCalledTimes(1);
    expect(auth.isAuthenticated()).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('stays signed in while the server restarts, and the next try goes through', () => {
    const { backend, auth, navigate, save } = setup();
    save().refresh.flush('', { status: 502, statusText: 'Bad Gateway' });
    expect(auth.isAuthenticated()).toBe(true);

    const { saved, refresh } = save();
    refresh.flush(session('new'));
    const retried = backend.expectOne('/api/patients');
    expect(retried.request.headers.get('Authorization')).toBe('Bearer new');
    retried.flush({ id: 'p1' });

    expect(saved).toHaveBeenCalledWith({ id: 'p1' });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('signs out when the server refuses', () => {
    const { auth, navigate, save } = setup();
    save().refresh.flush(
      { code: 'ERR_SESSION_REVOKED' },
      { status: 401, statusText: 'Unauthorized' },
    );

    expect(auth.isAuthenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/login']);
  });
});
