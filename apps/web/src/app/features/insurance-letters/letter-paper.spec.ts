import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { LetterPaper } from './letter-paper';

describe('LetterPaper', () => {
  beforeEach(() => localStorage.clear());

  it("starts on the clinic's own A5 letterhead, on its side, and draws one on A4", () => {
    const paper = TestBed.inject(LetterPaper);
    expect([paper.size(), paper.drawn()]).toEqual(['a5-landscape', false]);
    paper.setSize('a4');
    expect(paper.drawn()).toBe(true);
    paper.setSize('a5-landscape');
    expect(paper.drawn()).toBe(false);
  });

  it('keeps the letterhead as it was when A5 is turned', () => {
    const paper = TestBed.inject(LetterPaper);
    paper.drawn.set(true);
    paper.setSize('a5-portrait');
    expect(paper.drawn()).toBe(true);
  });

  it('puts a computer that remembers plain «a5» on its side', () => {
    localStorage.setItem('pb-letter-paper', 'a5 drawn');
    const paper = TestBed.inject(LetterPaper);
    expect([paper.size(), paper.drawn()]).toEqual(['a5-landscape', true]);
  });

  it('remembers the paper on this computer', () => {
    const paper = TestBed.inject(LetterPaper);
    paper.setSize('a4');
    paper.drawn.set(false);
    TestBed.tick();

    TestBed.resetTestingModule();
    const later = TestBed.inject(LetterPaper);
    expect([later.size(), later.drawn()]).toEqual(['a4', false]);
  });
});
