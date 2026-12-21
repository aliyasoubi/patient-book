import {
  ApplicationRef,
  ComponentRef,
  EnvironmentInjector,
  Injectable,
  Type,
  createComponent,
  inject,
} from '@angular/core';

import type { PaperSize } from './paper';

/** The weights the printed sheets set Vazirmatn in: body text, and bold for titles and names. */
const PRINT_WEIGHTS = [400, 700] as const;

type Inputs = Readonly<Record<string, unknown>>;

/**
 * Put one component on paper on its own, or in a PDF: it is drawn at the end
 * of the page, out of sight, and either the rest of the app is hidden from
 * the printer (`body.pb-printing` in styles.scss) and the browser's print
 * dialog opens, or it is saved as a file. The component's own styles set the
 * paper — a named `@page` for its size and margins.
 */
@Injectable({ providedIn: 'root' })
export class PrintService {
  private readonly appRef = inject(ApplicationRef);
  private readonly injector = inject(EnvironmentInjector);
  private current: { ref: ComponentRef<unknown>; host: HTMLElement } | null = null;

  async print<T>(component: Type<T>, inputs: Inputs): Promise<void> {
    const host = await this.draw(component, inputs);
    if (this.current?.host !== host) return;
    document.body.classList.add('pb-printing');
    window.addEventListener('afterprint', () => this.clear(), { once: true });
    window.print();
  }

  /** The component's one page as a PDF download called `fileName`. */
  async savePdf<T>(
    component: Type<T>,
    inputs: Inputs,
    paper: PaperSize,
    fileName: string,
  ): Promise<void> {
    const host = await this.draw(component, inputs);
    try {
      const page = host.querySelector<HTMLElement>('[data-page]');
      if (!page) throw new Error('Nothing to save');
      const { elementPdf } = await import('./pdf');
      const url = URL.createObjectURL(await elementPdf(page, paper));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      // Safari reads the file only after the click has returned.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } finally {
      if (this.current?.host === host) this.clear();
    }
  }

  private async draw<T>(component: Type<T>, inputs: Inputs): Promise<HTMLElement> {
    this.clear();
    const host = document.createElement('div');
    host.className = 'pb-print';
    host.setAttribute('aria-hidden', 'true');
    document.body.appendChild(host);
    const ref = createComponent(component, {
      environmentInjector: this.injector,
      hostElement: host.appendChild(document.createElement('div')),
    });
    for (const [name, value] of Object.entries(inputs)) ref.setInput(name, value);
    this.appRef.attachView(ref.hostView);
    this.current = { ref, host };
    // Loaded before the sheet measures itself, and before the browser lays it
    // out for print: in the fallback face a title or a name takes other room,
    // and without the bold it would print in that face whenever nothing on
    // screen was bold yet.
    ref.changeDetectorRef.detectChanges();
    const text = host.textContent ?? '';
    await Promise.all(
      PRINT_WEIGHTS.map((weight) => document.fonts.load(`${weight} 11pt Vazirmatn`, text)),
    ).catch(() => undefined);
    // A whole pass, so the sheet's own after-render work (fitting the page) runs.
    if (this.current?.host === host) this.appRef.tick();
    return host;
  }

  private clear(): void {
    if (!this.current) return;
    const { ref, host } = this.current;
    this.current = null;
    this.appRef.detachView(ref.hostView);
    ref.destroy();
    host.remove();
    document.body.classList.remove('pb-printing');
  }
}
