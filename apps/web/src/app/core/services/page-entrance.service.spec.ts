import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';

import { PageEntrance } from './page-entrance.service';

@Component({ standalone: true, template: '' })
class Blank {}

describe('PageEntrance', () => {
  let router: Router;
  let entrance: PageEntrance;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        PageEntrance,
        provideRouter([
          { path: 'dashboard', component: Blank },
          { path: 'patients', component: Blank },
          { path: 'patients/:id', component: Blank },
        ]),
      ],
    });
    router = TestBed.inject(Router);
    entrance = TestBed.inject(PageEntrance);
  });

  it('plays a page in full the first time and quickly after that', async () => {
    await router.navigateByUrl('/dashboard');
    expect(entrance.revisit()).toBe(false);
    await router.navigateByUrl('/patients');
    expect(entrance.revisit()).toBe(false);
    await router.navigateByUrl('/dashboard');
    expect(entrance.revisit()).toBe(true);
  });

  it("counts every patient's file as one page", async () => {
    await router.navigateByUrl('/patients/1');
    await router.navigateByUrl('/patients');
    await router.navigateByUrl('/patients/2');
    expect(entrance.revisit()).toBe(true);
  });

  it('keeps a first visit a first visit through a new search', async () => {
    await router.navigateByUrl('/patients');
    await router.navigateByUrl('/patients?q=a');
    expect(entrance.revisit()).toBe(false);
  });
});
