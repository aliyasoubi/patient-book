import { ElementRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { answerFromTop, scrollListByKey } from './scroll-edges';

/** A page with its list inside, which scrolls or leaves that to the page. */
const page = (listScrolls: boolean) => {
  const main = document.createElement('main');
  main.className = 'page';
  main.tabIndex = -1;
  main.innerHTML = `<button>new</button><div class="pb-list-scroll"></div>`;
  main.addEventListener('keydown', scrollListByKey);
  document.body.append(main);
  const list = main.querySelector<HTMLElement>('.pb-list-scroll')!;
  list.style.overflowY = listScrolls ? 'auto' : 'visible';
  const press = (key: string, on: HTMLElement = main) => {
    on.focus();
    on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    return document.activeElement;
  };
  return { main, list, press, button: main.querySelector('button')! };
};

describe('scrollListByKey', () => {
  afterEach(() => document.body.replaceChildren());

  it('hands the scrolling keys to the list that scrolls inside the page', () => {
    const { list, press } = page(true);
    expect(press('PageDown')).toBe(list);
  });

  it('leaves the focus where it is for other keys, controls and pages that scroll whole', () => {
    const { main, press, button } = page(true);
    expect(press('Tab')).toBe(main);
    expect(press('PageDown', button)).toBe(button);
    const whole = page(false);
    expect(whole.press('PageDown')).toBe(whole.main);
  });
});

describe('answerFromTop', () => {
  it('goes back to the first row for a new question, and only then', () => {
    const list = document.createElement('div');
    const asked = signal('all');
    TestBed.runInInjectionContext(() => answerFromTop(() => new ElementRef(list), asked));
    TestBed.tick();
    list.scrollTop = 700;
    asked.set('all');
    TestBed.tick();
    expect(list.scrollTop).toBe(700);
    asked.set('late');
    TestBed.tick();
    expect(list.scrollTop).toBe(0);
  });
});
