import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { PersianCountPipe } from '../../shared/pipes/persian-number.pipe';
import { treatmentIcon } from '../../shared/labels';
import { PbIcon } from '../../shared/ui';
import { scrollerOf } from '../../shared/ui/scroll-edges';
import type { TreatmentType } from '../patients/data/patient.model';

/**
 * The treatments a patient file can record, folded under the statistics:
 * a heading with how many, opening on its own height to the full list.
 */
@Component({
  selector: 'pb-stats-catalogue',
  standalone: true,
  imports: [PersianCountPipe, PbIcon, TranslatePipe],
  templateUrl: './stats-catalogue.html',
  styleUrl: './stats-catalogue.scss',
})
export class StatsCatalogue {
  protected readonly treatmentIcon = treatmentIcon;
  readonly types = input.required<TreatmentType[]>();
  protected readonly open = signal(false);
  private readonly destroyRef = inject(DestroyRef);
  private revealFrame = 0;

  constructor() {
    this.destroyRef.onDestroy(() => cancelAnimationFrame(this.revealFrame));
  }

  protected toggle(catalogue: HTMLElement): void {
    cancelAnimationFrame(this.revealFrame);
    this.open.update((open) => !open);
    if (!this.open()) return;

    const area = catalogue.closest<HTMLElement>('.pb-list-scroll');
    if (!area) return;
    const viewport = scrollerOf(area);

    // Follow the expanding grid only until the heading reaches the top.
    const reveal = () => {
      const bounds = viewport.getBoundingClientRect();
      const section = catalogue.getBoundingClientRect();
      const distance = Math.min(section.bottom - bounds.bottom, section.top - bounds.top);
      if (distance > 0) viewport.scrollTop += distance;
      if (section.top > bounds.top && catalogue.getAnimations({ subtree: true }).length) {
        this.revealFrame = requestAnimationFrame(reveal);
      }
    };
    this.revealFrame = requestAnimationFrame(reveal);
  }
}
