import { describe, expect, it } from 'vitest';

import { pagePdf } from './pdf';

describe('pagePdf', () => {
  const picture = new Uint8Array([0x78, 0x9c, 0x00, 0xff, 0x0a, 0x0d]);
  const read = (pdf: Uint8Array): string =>
    Array.from(pdf, (byte) => String.fromCharCode(byte)).join('');

  it('is one page the size of its paper', () => {
    expect(read(pagePdf('a5-landscape', 2, 3, picture))).toContain('/MediaBox [0 0 595.28 419.53]');
    expect(read(pagePdf('a5-portrait', 2, 3, picture))).toContain('/MediaBox [0 0 419.53 595.28]');
    expect(read(pagePdf('a4', 2, 3, picture))).toContain('/MediaBox [0 0 595.28 841.89]');
  });

  it('points a reader at every object, and at the picture byte for byte', () => {
    const pdf = pagePdf('a5-portrait', 2, 3, picture);
    const text = read(pdf);

    const xref = Number(/startxref\n(\d+)\n/.exec(text)?.[1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => +m[1]);
    expect(offsets).toHaveLength(5);
    offsets.forEach((at, i) => expect(text.slice(at).startsWith(`${i + 1} 0 obj\n`)).toBe(true));

    expect(text).toContain(`/Length ${picture.length} >>\nstream\n`);
    const start = text.lastIndexOf('stream\n', text.lastIndexOf('endstream') - 1) + 7;
    expect(pdf.slice(start, start + picture.length)).toEqual(picture);
  });
});
