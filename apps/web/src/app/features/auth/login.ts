import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  FormBuilder,
  FormControl,
  FormGroupDirective,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';

import { AuthService } from '../../core/services/auth.service';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { PbBanner, PbButton, PbLogo, PbTextField } from '../../shared/ui';

@Component({
  selector: 'pb-login',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatProgressBarModule,
    PbTextField,
    PbButton,
    PbLogo,
    MatIconModule,
    TranslatePipe,
    PbBanner,
  ],
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class Login {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly formDirective = viewChild.required(FormGroupDirective);

  protected readonly loading = signal(false);
  protected readonly errorMessage = signal<string | null>(null);
  /** Caps Lock is the usual reason a correct password is rejected — say so before submit. */
  protected readonly capsLock = signal(false);
  protected readonly form = this.fb.nonNullable.group({
    username: ['', [Validators.required, Validators.maxLength(64)]],
    password: ['', [Validators.required, Validators.maxLength(128)]],
  });
  /**
   * The account has two-step sign-in: the password was right, and the
   * authenticator's code (or a recovery code) is asked for next.
   */
  protected readonly askCode = signal(false);
  protected readonly codeControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(32)],
  });

  /** Shown on the branding panel — a quick reminder of what signing in unlocks. */
  protected readonly features = [
    { icon: 'groups', label: 'auth.feature.patients' },
    { icon: 'event_available', label: 'auth.feature.followUps' },
    { icon: 'straighten', label: 'auth.feature.treatments' },
    { icon: 'inventory', label: 'auth.feature.inventory' },
  ];

  protected trackCapsLock(event: Event): void {
    // Browser autofill fires bare `Event`s named keydown/keyup, with no modifier state.
    if (event instanceof KeyboardEvent) {
      this.capsLock.set(event.getModifierState('CapsLock'));
    }
  }

  protected submit(): void {
    if (this.form.invalid || this.loading()) {
      this.form.markAllAsTouched();
      return;
    }
    if (this.askCode() && this.codeControl.invalid) {
      this.codeControl.markAsTouched();
      return;
    }
    this.loading.set(true);
    this.errorMessage.set(null);

    const { username, password } = this.form.getRawValue();
    const code = this.askCode() ? this.codeControl.value.trim() : undefined;
    this.auth.login(username, password, code).subscribe({
      next: (session) => {
        const returnUrl = session.user.mustChangePassword
          ? '/settings/account'
          : (this.route.snapshot.queryParamMap.get('returnUrl') ?? '/dashboard');
        void this.router.navigateByUrl(returnUrl);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        const apiCode =
          error instanceof HttpErrorResponse
            ? (error.error as { code?: string } | null)?.code
            : undefined;
        if (apiCode === 'ERR_TOTP_REQUIRED') {
          this.showCodeStep();
          return;
        }
        // One place decides how an API error code reads; this screen just shows it.
        this.errorMessage.set(this.errors.translate(error));
        if (apiCode === 'ERR_TOTP_INVALID') {
          this.formDirective().resetForm(this.form.getRawValue());
          this.codeControl.reset();
          return;
        }
        this.back();
        this.form.controls.password.reset();
      },
    });
  }

  /** Back to the password, to sign in as someone else. */
  protected back(): void {
    this.askCode.set(false);
    this.codeControl.reset();
  }

  private showCodeStep(): void {
    // Not yet submitted as far as the new field knows, or it opens already
    // marked as missing. The username and password are kept.
    this.formDirective().resetForm(this.form.getRawValue());
    this.askCode.set(true);
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLInputElement>('.login__code input')?.focus(),
      {
        injector: this.injector,
      },
    );
  }
}
