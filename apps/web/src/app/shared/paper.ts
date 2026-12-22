/** The papers the clinic's letters go out on, each the way it is fed. */
export type PaperSize = 'a5-landscape' | 'a5-portrait' | 'a4';

/** As the letter stands on it, in millimetres. */
export const PAPER_MM: Readonly<Record<PaperSize, { width: number; height: number }>> = {
  'a5-landscape': { width: 210, height: 148 },
  'a5-portrait': { width: 148, height: 210 },
  a4: { width: 210, height: 297 },
};

const PX_PER_MM = 96 / 25.4;

/** A paper's size in CSS pixels, as the browser lays it out. */
export function paperPx(paper: PaperSize): { width: number; height: number } {
  const { width, height } = PAPER_MM[paper];
  return { width: width * PX_PER_MM, height: height * PX_PER_MM };
}
