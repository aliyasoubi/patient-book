import { Component, computed, inject, output, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AuthService, type TotpSetup } from '../../core/services/auth.service';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import {
  PbAutoHeight,
  PbBanner,
  PbButton,
  PbCopyButton,
  PbLogo,
  PbStatusChip,
  PbSurface,
  PbTextField,
  ToastService,
} from '../../shared/ui';

/**
 * Two-step sign-in for an administrator's own account: after the password,
 * a code from an authenticator app on their phone. Set up here by scanning a
 * QR code, with recovery codes for the day the phone is lost; turned off
 * here with the password.
 */
@Component({
  selector: 'pb-two-step',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
    PbAutoHeight,
    PbBanner,
    PbButton,
    PbCopyButton,
    PbLogo,
    PbStatusChip,
    PbSurface,
    PbTextField,
  ],
  templateUrl: './two-step.html',
  styleUrl: './two-step.scss',
})
export class TwoStep {
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);

  protected readonly enabled = computed(() => this.auth.user()?.totpEnabled ?? false);
  protected readonly busy = signal(false);
  /** A secret being set up: shown as a QR code until a code confirms it. */
  protected readonly setup = signal<TotpSetup | null>(null);
  /** Shown once, right after it is turned on. */
  protected readonly recoveryCodes = signal<string[] | null>(null);
  protected readonly turningOff = signal(false);
  /** Turned on: every other browser signed in to the account was signed out. */
  readonly turnedOn = output<void>();

  /** The secret in groups of four, for typing into the app by hand. */
  protected readonly secretGroups = computed(
    () =>
      this.setup()
        ?.secret.match(/.{1,4}/g)
        ?.join(' ') ?? '',
  );

  protected readonly codeForm = new FormGroup({
    code: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(32)],
    }),
  });
  protected readonly offForm = new FormGroup({
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(128)],
    }),
  });

  protected start(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.auth.totpSetup().subscribe({
      next: (setup) => {
        this.busy.set(false);
        this.setup.set(setup);
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.toast.error(this.errors.translate(error));
      },
    });
  }

  protected cancel(): void {
    this.setup.set(null);
    this.codeForm.reset();
  }

  protected confirm(): void {
    const setup = this.setup();
    const { code } = this.codeForm.controls;
    if (!setup || this.busy()) return;
    if (code.invalid) {
      code.markAsTouched();
      return;
    }
    this.busy.set(true);
    this.auth.totpEnable(setup.secret, code.value.trim()).subscribe({
      next: (codes) => {
        this.busy.set(false);
        this.setup.set(null);
        this.codeForm.reset();
        this.recoveryCodes.set(codes);
        this.turnedOn.emit();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        code.setErrors({ server: this.errors.translate(error) });
        code.markAsTouched();
      },
    });
  }

  protected copyCodes(): void {
    const codes = this.recoveryCodes();
    if (!codes) return;
    void navigator.clipboard.writeText(codes.join('\n')).then(
      () => this.say(this.i18n.instant('twoStep.copied')),
      () => undefined,
    );
  }

  protected doneWithCodes(): void {
    this.recoveryCodes.set(null);
    this.say(this.i18n.instant('twoStep.enabled'));
  }

  protected cancelTurnOff(): void {
    this.turningOff.set(false);
    this.offForm.reset();
  }

  protected turnOff(): void {
    const { password } = this.offForm.controls;
    if (this.busy()) return;
    if (password.invalid) {
      password.markAsTouched();
      return;
    }
    this.busy.set(true);
    this.auth.totpDisable(password.value).subscribe({
      next: () => {
        this.busy.set(false);
        this.cancelTurnOff();
        this.say(this.i18n.instant('twoStep.disabled'));
      },
      error: (error: unknown) => {
        this.busy.set(false);
        password.setErrors({ server: this.errors.translate(error) });
        password.markAsTouched();
      },
    });
  }

  private say(message: string): void {
    this.toast.success(message);
  }
}
