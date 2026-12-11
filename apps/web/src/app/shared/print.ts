import {
  ApplicationRef,
  ComponentRef,
  EnvironmentInjector,
  Injectable,
  Type,
  createComponent,
  inject,
} from '@angular/core';

/**
 * Print one component on its own: it is drawn at the end of the page, the
 * rest of the app is hidden from the printer (`body.pb-printing` in
 * styles.scss), and the browser's print dialog opens. The component's own
 * styles set the paper — a named `@page` for its size and margins.
 */
@Injectable({ providedIn: 'root' })
export class PrintService {
  private readonly appRef = inject(ApplicationRef);
  private readonly injector = inject(EnvironmentInjector);
  private current: { ref: ComponentRef<unknown>; host: HTMLElement } | null = null;

  async print<T>(component: Type<T>, inputs: Readonly<Record<string, unknown>>): Promise<void> {
    this.clear();
    const host = document.createElement('div');
    host.className = 'pb-print';
    document.body.appendChild(host);
    const ref = createComponent(component, {
      environmentInjector: this.injector,
      hostElement: host.appendChild(document.createElement('div')),
    });
    for (const [name, value] of Object.entries(inputs)) ref.setInput(name, value);
    this.appRef.attachView(ref.hostView);
    ref.changeDetectorRef.detectChanges();
    this.current = { ref, host };
    document.body.classList.add('pb-printing');
    // The Persian face may not be loaded yet if nothing on screen used its
    // weight; printing before it arrives prints the fallback font. A face
    // starts loading only once laid out, so lay the sheet out first.
    void host.offsetHeight;
    await document.fonts.ready;
    window.addEventListener('afterprint', () => this.clear(), { once: true });
    window.print();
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
