import type { TranslateService } from '@ngx-translate/core';

import { chartQuadrants, positionOf, toothName, WISDOM_POSITION } from './teeth';

export type ToothShapeKind = 'incisor' | 'lateral' | 'canine' | 'premolar' | 'molar' | 'wisdom';

/** One tooth's drawing, in millimetres: `width` across, `BOX_HEIGHT` tall. */
interface ToothDrawing {
  width: number;
  root: string;
  pulp: string;
  crown: string;
  shade: string;
  edge: string;
  detail: string;
}

/**
 * Every tooth's box is this tall, in mm: the root toward the top, the crown's
 * edge at the bottom, so the crowns of a row meet the bite on one line.
 */
const BOX_HEIGHT = 21.4;

/** Each tooth is drawn at this scale, so none is stretched or squeezed. */
const PX_PER_MM = 4.5;

/**
 * Each tooth as the dentist sees it from the front, in its real proportions:
 * crowns at their usual widths and heights, roots at about two thirds of
 * their length so the crowns lead. A central incisor is a broad shovel with a
 * straight edge, a lateral a smaller one with rounder corners, a canine comes
 * to a point, a premolar to a single cusp, and a molar has two cusps (three on
 * the lower first molar) over two or three roots. Every root ends round.
 *
 * Drawn for the patient's right side, mesial (toward the midline) on the
 * right; the other side is its mirror image. The lower teeth are drawn the same
 * way up and flipped by the stylesheet, so their crowns also face the bite.
 * Flat layers give depth without gradients: `shade`, the crown's distal side
 * turning away along the arch; `edge`, the faintly blue enamel at a front
 * tooth's biting edge; `pulp`, the canal in each root; `detail`, the labial
 * ridge or the grooves between cusps.
 */
const UPPER: Record<number, ToothDrawing> = {
  1: {
    width: 9.4,
    root: 'M1.4 11.95C1.35 7.75 3.2 5.35 3.35 3.15A1.2 1.2 0 0 1 5.75 3.15C5.9 5.35 8.05 7.75 8 11.95Z',
    pulp: 'M4.55 3.87L4.7 11.35',
    crown:
      'M1.4 10.95C1.25 13.5 0.4 14.72 0.4 19.25Q0.4 20.85 2 20.85L8.3 21.15Q9 21.15 9 20.45C9 14.72 8.15 13.5 8 10.95C6.35 8.68 3.05 8.68 1.4 10.95Z',
    shade: 'M1.75 11.15C0.8 14.01 0.7 18.09 1.84 20.5C2.12 17.58 2.29 14.52 1.75 11.15Z',
    edge: 'M0.45 18.75Q0.45 20.85 2 20.85L8.3 21.15Q8.95 21.15 8.95 20.15C8.5 19.75 0.9 19.5 0.45 18.75Z',
    detail: 'M6.16 14.01C6.42 15.54 6.42 16.56 6.08 17.89',
  },
  2: {
    width: 7.6,
    root: 'M1.3 13.35C1.25 9.23 2.5 6.88 2.65 4.55A1 1 0 0 1 4.65 4.55C4.8 6.88 6.35 9.23 6.3 13.35Z',
    pulp: 'M3.65 5.15L3.8 12.75',
    crown:
      'M1.3 12.35C1.16 14.55 0.4 15.61 0.4 18.55Q0.4 20.65 2.5 20.65L6.1 21.15Q7.2 21.15 7.2 20.05C7.2 15.61 6.44 14.55 6.3 12.35C5.05 10.35 2.55 10.35 1.3 12.35Z',
    shade: 'M1.65 12.55C0.8 14.99 0.7 18.51 2.29 20.3C1.76 18.07 1.9 15.43 1.65 12.55Z',
    edge: 'M0.45 18.05Q0.45 20.65 2.5 20.65L6.1 21.15Q7.15 21.15 7.15 19.75C6.7 19.75 0.9 19.3 0.45 18.05Z',
    detail: 'M4.96 14.99C5.16 16.31 5.16 17.19 4.89 18.33',
  },
  3: {
    width: 8.6,
    root: 'M1.5 12.15C1.45 7.28 2.85 4.49 3 1.65A1.1 1.1 0 0 1 5.2 1.65C5.35 4.49 7.15 7.28 7.1 12.15Z',
    pulp: 'M4.1 2.31L4.3 11.55',
    crown:
      'M1.5 11.15C1.34 13.65 0.4 15.05 0.4 17.15C0.5 18.95 3.77 21.15 4.65 21.15C5.53 21.15 8.1 19.5 8.2 18.15C8.2 15.7 7.27 13.65 7.1 11.15C5.7 9.28 2.9 9.28 1.5 11.15Z',
    shade: 'M1.85 11.35C0.8 14.15 0.7 16.85 1 17.75C2.27 15.65 2.27 14.65 1.85 11.35Z',
    edge: 'M0.55 17.5C0.6 18.95 3.77 21.1 4.65 21.1C5.53 21.1 8 19.5 8.05 18.5C7.6 18.78 5.31 20.1 4.65 20.1C3.99 20.1 1 17.78 0.55 17.5Z',
    detail: 'M4.44 14.15C4.51 15.65 4.65 16.95 4.65 18.15',
  },
  4: {
    width: 8,
    root: 'M1.5 13.95C1.4 9.99 2.15 7.61 2.2 5A0.95 0.95 0 0 1 4.1 5C4 8.01 3.75 6.46 4 7.06C4.25 6.46 3.95 7.83 3.85 4.75A1 1 0 0 1 5.85 4.75C5.9 7.42 6.6 9.87 6.5 13.95Z',
    pulp: 'M3.15 5.25L3.7 13.35M4.85 4.95L4.3 13.35',
    crown:
      'M1.5 12.95C1.34 15 0.4 16.92 0.4 19.05C0.5 19.99 2.68 21.15 3.8 21.15C4.92 21.15 7.5 19.88 7.6 18.85C7.6 16.78 6.67 15 6.5 12.95C5.25 11.62 2.75 11.62 1.5 12.95Z',
    shade: 'M1.85 13.15C0.8 15.41 0.7 18.75 1 19.65C2.13 17.82 2.13 15.82 1.85 13.15Z',
    edge: '',
    detail: 'M3.92 15.41C3.88 16.64 3.8 17.71 3.8 18.69',
  },
  5: {
    width: 7.6,
    root: 'M1.3 14.35C1.25 9.98 2.35 7.49 2.5 5.05A1.1 1.1 0 0 1 4.7 5.05C4.85 7.49 6.35 9.98 6.3 14.35Z',
    pulp: 'M3.6 5.71L3.8 13.75',
    crown:
      'M1.3 13.35C1.16 15.3 0.4 17.12 0.4 19.15C0.5 20.05 2.52 21.15 3.8 21.15C5.08 21.15 7.1 20.05 7.2 19.15C7.2 17.12 6.44 15.3 6.3 13.35C5.05 12.02 2.55 12.02 1.3 13.35Z',
    shade: 'M1.65 13.55C0.8 15.69 0.7 18.85 1 19.75C2.03 17.98 2.03 16.08 1.65 13.55Z',
    edge: '',
    detail: 'M3.8 15.69C3.8 16.86 3.8 17.87 3.8 18.81',
  },
  6: {
    width: 11,
    root: 'M1.5 14.75C1.4 11.23 1.55 9.12 1.9 7.05A1.1 1.1 0 0 1 4.1 7.05C4 9.47 4.3 10.15 4.55 10.75C4.8 10.15 4.7 8.75 4.6 5.85A1.1 1.1 0 0 1 6.8 5.85C6.7 8.75 6.5 10.15 6.75 10.75C7 10.15 7.1 9.11 7 6.55A1.2 1.2 0 0 1 9.4 6.55C9.75 8.73 9.6 10.99 9.5 14.75Z',
    pulp: 'M3 7.15L4.38 14.15M5.7 5.95L5.59 14.15M8.2 6.55L6.72 14.15',
    crown:
      'M1.5 13.75C1.28 15.23 0.4 16.99 0.4 19.15C1.06 20.72 1.86 21 3.05 21C4.11 21 4.93 20.56 5.4 19.9C6.01 20.96 6.75 21.15 7.85 21.15C9.09 21.15 10.05 20.43 10.6 19.35C10.6 17.11 9.72 15.23 9.5 13.75C7.5 12.68 3.5 12.68 1.5 13.75Z',
    shade: 'M1.9 13.95C0.8 15.6 0.7 18.75 1.1 19.65C2.44 17.67 2.44 16.34 1.9 13.95Z',
    edge: '',
    detail: 'M5.4 19.8C5.45 18.57 5.5 17.68 5.55 16.86',
  },
  7: {
    width: 10,
    root: 'M1.3 15.15C1.2 11.87 1.65 9.9 1.85 8A1.05 1.05 0 0 1 3.95 8C3.85 10.23 4 9.95 4.25 10.55C4.5 9.95 4.3 9.51 4.2 6.8A1.05 1.05 0 0 1 6.3 6.8C6.2 9.51 5.9 9.95 6.15 10.55C6.4 9.95 6.4 9.87 6.3 7.45A1.1 1.1 0 0 1 8.5 7.45C8.7 9.52 8.8 11.63 8.7 15.15Z',
    pulp: 'M2.9 8.15L4.06 14.55M5.25 6.95L5.11 14.55M7.4 7.55L6.08 14.55',
    crown:
      'M1.3 14.15C1.12 15.55 0.4 17.15 0.4 19.15C1.03 20.68 1.78 20.95 2.9 20.95C3.87 20.95 4.62 20.59 5.05 20.05C5.56 20.99 6.18 21.15 7.1 21.15C8.23 21.15 9.1 20.47 9.6 19.45C9.6 17.33 8.88 15.55 8.7 14.15C6.85 13.08 3.15 13.08 1.3 14.15Z',
    shade: 'M1.7 14.35C0.8 15.9 0.7 18.75 1.1 19.65C2.24 17.75 2.24 16.6 1.7 14.35Z',
    edge: '',
    detail: 'M5.05 19.95C5.1 18.79 5.15 17.95 5.2 17.09',
  },
  8: {
    width: 9.4,
    root: 'M1.5 15.55C1.45 12.19 2.65 10.27 2.8 8.95A1.4 1.4 0 0 1 5.6 8.95C5.75 10.27 7.95 12.19 7.9 15.55Z',
    pulp: 'M4.2 9.15L4.7 14.95',
    crown:
      'M1.2 14.55C1.04 15.87 0.4 17.37 0.4 19.25C1 20.65 1.72 20.9 2.8 20.9C3.7 20.9 4.4 20.6 4.8 20.15C5.28 21 5.85 21.15 6.7 21.15C7.74 21.15 8.54 20.47 9 19.45C9 17.49 8.36 15.87 8.2 14.55C6.45 13.75 2.95 13.75 1.2 14.55Z',
    shade: 'M1.6 14.75C0.8 16.2 0.7 18.85 1.1 19.75C2.12 17.93 2.12 16.86 1.6 14.75Z',
    edge: '',
    detail: 'M4.8 20.05C4.85 18.96 4.9 18.17 4.95 17.32',
  },
};

const LOWER: Record<number, ToothDrawing> = {
  1: {
    width: 6.4,
    root: 'M1.3 13.15C1.25 8.7 2.05 6.15 2.2 3.4A0.85 0.85 0 0 1 3.9 3.4C4.05 6.15 5.15 8.7 5.1 13.15Z',
    pulp: 'M3.05 3.91L3.2 12.55',
    crown:
      'M1.3 12.15C1.16 14.4 0.4 15.48 0.4 20.35Q0.4 21.1 1.15 21.1L5.5 21.15Q6 21.15 6 20.65C6 15.48 5.24 14.4 5.1 12.15C4.15 10.42 2.25 10.42 1.3 12.15Z',
    shade: 'M1.65 12.35C0.8 14.85 0.7 18.45 1.08 20.75C1.52 18 1.63 15.3 1.65 12.35Z',
    edge: 'M0.45 19.85Q0.45 21.1 1.15 21.1L5.5 21.15Q5.95 21.15 5.95 20.35C5.5 19.75 0.9 19.75 0.45 19.85Z',
    detail: 'M4.15 14.85C4.32 16.2 4.32 17.1 4.1 18.27',
  },
  2: {
    width: 6.8,
    root: 'M1.4 12.75C1.35 8.13 2.25 5.49 2.4 2.6A0.85 0.85 0 0 1 4.1 2.6C4.25 5.49 5.45 8.13 5.4 12.75Z',
    pulp: 'M3.25 3.11L3.4 12.15',
    crown:
      'M1.4 11.75C1.25 14.1 0.4 15.23 0.4 19.95Q0.4 21 1.45 21L5.8 21.15Q6.4 21.15 6.4 20.55C6.4 15.23 5.55 14.1 5.4 11.75C4.4 10.02 2.4 10.02 1.4 11.75Z',
    shade: 'M1.75 11.95C0.8 14.57 0.7 18.33 1.35 20.65C1.6 17.86 1.72 15.04 1.75 11.95Z',
    edge: 'M0.45 19.45Q0.45 21 1.45 21L5.8 21.15Q6.35 21.15 6.35 20.25C5.9 19.75 0.9 19.65 0.45 19.45Z',
    detail: 'M4.42 14.57C4.6 15.98 4.6 16.92 4.36 18.14',
  },
  3: {
    width: 7.8,
    root: 'M1.2 11.35C1.15 6.65 2.55 3.96 2.7 1.15A1 1 0 0 1 4.7 1.15C4.85 3.96 6.65 6.65 6.6 11.35Z',
    pulp: 'M3.7 1.75L3.9 10.75',
    crown:
      'M1.2 10.35C1.08 13.05 0.4 15.16 0.4 17.75C0.5 19.28 3.19 21.15 4.15 21.15C5.11 21.15 7.3 19.83 7.4 18.75C7.4 15.81 6.72 13.05 6.6 10.35C5.25 8.75 2.55 8.75 1.2 10.35Z',
    shade: 'M1.55 10.55C0.8 13.59 0.7 17.45 1 18.35C2.08 16.13 2.08 14.13 1.55 10.55Z',
    edge: 'M0.55 18.1C0.6 19.28 3.19 21.1 4.15 21.1C5.11 21.1 7.2 19.83 7.25 19.1C6.8 19.38 4.87 20.1 4.15 20.1C3.43 20.1 1 18.38 0.55 18.1Z',
    detail: 'M4 13.59C4.05 15.21 4.15 16.61 4.15 17.91',
  },
  4: {
    width: 7.8,
    root: 'M1.5 13.75C1.45 9.3 2.6 6.75 2.75 4.1A0.95 0.95 0 0 1 4.65 4.1C4.8 6.75 6.35 9.3 6.3 13.75Z',
    pulp: 'M3.7 4.67L3.9 13.15',
    crown:
      'M1.5 12.75C1.34 14.85 0.4 16.71 0.4 18.85C0.5 19.88 3.01 21.15 4.05 21.15C5.09 21.15 7.3 19.77 7.4 18.65C7.4 16.58 6.47 14.85 6.3 12.75C5.1 11.42 2.7 11.42 1.5 12.75Z',
    shade: 'M1.85 12.95C0.8 15.27 0.7 18.55 1 19.45C2.08 17.59 2.08 15.69 1.85 12.95Z',
    edge: '',
    detail: 'M3.96 15.27C3.99 16.53 4.05 17.62 4.05 18.63',
  },
  5: {
    width: 8,
    root: 'M1.5 14.15C1.45 9.61 2.65 7.02 2.8 4.35A1 1 0 0 1 4.8 4.35C4.95 7.02 6.55 9.61 6.5 14.15Z',
    pulp: 'M3.8 4.95L4 13.55',
    crown:
      'M1.5 13.15C1.34 15.15 0.4 17.05 0.4 19.15C0.5 20.05 2.72 21.15 4 21.15C5.28 21.15 7.5 20.05 7.6 19.15C7.6 17.05 6.67 15.15 6.5 13.15C5.25 11.82 2.75 11.82 1.5 13.15Z',
    shade: 'M1.85 13.35C0.8 15.55 0.7 18.85 1 19.75C2.13 17.95 2.13 15.95 1.85 13.35Z',
    edge: '',
    detail: 'M4 15.55C4 16.75 4 17.79 4 18.75',
  },
  6: {
    width: 11.8,
    root: 'M1.4 14.75C1.3 10.91 1.85 8.61 2.25 6.3A1.15 1.15 0 0 1 4.55 6.3C4.45 8.99 5.5 10.15 5.75 10.75C6 10.15 7.2 8.63 7.1 5.75A1.2 1.2 0 0 1 9.5 5.75C9.8 8.22 10.5 10.67 10.4 14.75Z',
    pulp: 'M3.4 6.35L4.78 14.15M8.3 5.75L6.98 14.15',
    crown:
      'M1.4 13.75C1.2 15.23 0.4 16.99 0.4 19.15C0.93 20.55 1.56 20.8 2.5 20.8C3.2 20.8 3.74 20.54 4.05 20.15C4.49 20.92 5.01 21.05 5.8 21.05C6.54 21.05 7.12 20.63 7.45 20C7.85 20.98 8.33 21.15 9.05 21.15C10.11 21.15 10.93 20.39 11.4 19.25C11.4 17.05 10.6 15.23 10.4 13.75C8.15 12.95 3.65 12.95 1.4 13.75Z',
    shade: 'M1.8 13.95C0.8 15.6 0.7 18.75 1.1 19.65C2.6 17.67 2.6 16.34 1.8 13.95Z',
    edge: '',
    detail: 'M4.05 20.05C4.1 18.82 4.15 17.93 4.2 16.86M7.45 19.9C7.5 18.67 7.55 17.78 7.6 16.86',
  },
  7: {
    width: 11.2,
    root: 'M1.3 15.15C1.2 11.47 2 9.26 2.3 7.05A1.1 1.1 0 0 1 4.5 7.05C4.4 9.63 5.4 10.15 5.65 10.75C5.9 10.15 6.75 9.27 6.65 6.5A1.15 1.15 0 0 1 8.95 6.5C9.25 8.88 10 11.23 9.9 15.15Z',
    pulp: 'M3.4 7.15L4.61 14.55M7.8 6.55L6.59 14.55',
    crown:
      'M1.3 14.15C1.12 15.55 0.4 17.21 0.4 19.25C1.1 20.74 1.94 21 3.2 21C4.26 21 5.08 20.6 5.55 20C6.15 20.98 6.87 21.15 7.95 21.15C9.23 21.15 10.23 20.43 10.8 19.35C10.8 17.27 10.08 15.55 9.9 14.15C7.75 13.35 3.45 13.35 1.3 14.15Z',
    shade: 'M1.7 14.35C0.8 15.9 0.7 18.85 1.1 19.75C2.48 17.85 2.48 16.6 1.7 14.35Z',
    edge: '',
    detail: 'M5.55 19.9C5.6 18.74 5.65 17.9 5.7 17.09',
  },
  8: {
    width: 10.6,
    root: 'M1.6 15.35C1.55 11.74 3.25 9.67 3.4 8.15A1.4 1.4 0 0 1 6.2 8.15C6.35 9.67 9.05 11.74 9 15.35Z',
    pulp: 'M4.8 8.35L5.3 14.75',
    crown:
      'M1.3 14.35C1.12 15.71 0.4 17.35 0.4 19.35C1.05 20.71 1.83 20.95 3 20.95C4.04 20.95 4.84 20.63 5.3 20.15C5.85 21 6.51 21.15 7.5 21.15C8.72 21.15 9.66 20.47 10.2 19.45C10.2 17.41 9.48 15.71 9.3 14.35C7.3 13.55 3.3 13.55 1.3 14.35Z',
    shade: 'M1.7 14.55C0.8 16.05 0.7 18.95 1.1 19.85C2.36 17.99 2.36 16.73 1.7 14.55Z',
    edge: '',
    detail: 'M5.3 20.05C5.35 18.93 5.4 18.11 5.45 17.21',
  },
};

function shapeOf(position: number): ToothShapeKind {
  if (position === 1) return 'incisor';
  if (position === 2) return 'lateral';
  if (position === 3) return 'canine';
  if (position <= 5) return 'premolar';
  if (position === WISDOM_POSITION) return 'wisdom';
  return 'molar';
}

export interface ToothView {
  fdi: number;
  position: number;
  wisdom: boolean;
  kind: ToothShapeKind;
  crown: string;
  root: string;
  detail: string;
  shade: string;
  edge: string;
  pulp: string;
  /** The drawing's box, in mm. */
  viewBox: string;
  /** Its size on screen, in px: wider for a molar than an incisor, every tooth as tall. */
  width: number;
  height: number;
  /** Mirrors the drawing for the patient's left, so every tooth's mesial side faces the midline. */
  mirror: string | null;
  /** How far the tooth sits from the bite line, so each row bends like an arch. */
  lift: number;
  /** Its lean in degrees, square to that curve: back teeth fan out like a real arch. */
  tilt: number;
  /** "6 upper right", for a screen reader and the tooltip. */
  name: string;
}

/** One quadrant's row: the patient's right or left half of a jaw. */
export interface JawHalf {
  side: 'right' | 'left';
  teeth: ToothView[];
}

export interface JawView {
  id: 'upper' | 'lower';
  /** i18n key. */
  label: string;
  /** The patient's right (the viewer's left), then their left. */
  halves: [JawHalf, JawHalf];
}

/**
 * The two rows of the chart as the dentist faces the patient: upper over
 * lower, each in two halves, the patient's right (the viewer's left) then
 * their left, every tooth with its drawing and its place on the arch.
 */
export function mouthView(i18n: TranslateService): JawView[] {
  const [upperRight, upperLeft, lowerRight, lowerLeft] = chartQuadrants(i18n);
  const view = (fdi: number): ToothView => {
    const position = positionOf(fdi);
    const wisdom = position === WISDOM_POSITION;
    const kind = shapeOf(position);
    const quadrant = Math.floor(fdi / 10);
    const shape = (quadrant >= 3 ? LOWER : UPPER)[position];
    // The viewer's left (the patient's right: 1x, 4x) leans one way, the other
    // side the other; the lower row is drawn flipped, so its sign turns over.
    const side = quadrant === 1 || quadrant === 3 ? -1 : 1;
    const patientsLeft = quadrant === 2 || quadrant === 3;
    return {
      fdi,
      position,
      wisdom,
      kind,
      crown: shape.crown,
      root: shape.root,
      detail: shape.detail,
      shade: shape.shade,
      edge: shape.edge,
      pulp: shape.pulp,
      viewBox: `0 0 ${shape.width} ${BOX_HEIGHT}`,
      width: Math.round(shape.width * PX_PER_MM * 10) / 10,
      height: Math.round(BOX_HEIGHT * PX_PER_MM * 10) / 10,
      mirror: patientsLeft ? `matrix(-1 0 0 1 ${shape.width} 0)` : null,
      lift: wisdom ? 27 : Math.round((position - 1) * (position - 1) * 0.7),
      tilt: side * (position - 1) * 1.7,
      name: toothName(fdi, i18n),
    };
  };
  return [
    {
      id: 'upper',
      label: 'tooth.upperJaw',
      halves: [
        { side: 'right', teeth: upperRight.teeth.map(view) },
        { side: 'left', teeth: upperLeft.teeth.map(view) },
      ],
    },
    {
      id: 'lower',
      label: 'tooth.lowerJaw',
      halves: [
        { side: 'right', teeth: lowerRight.teeth.map(view) },
        { side: 'left', teeth: lowerLeft.teeth.map(view) },
      ],
    },
  ];
}
