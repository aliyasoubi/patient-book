import type { TranslateService } from '@ngx-translate/core';

import { chartQuadrants, positionOf, toothName, WISDOM_POSITION } from './teeth';

export type ToothShapeKind = 'incisor' | 'lateral' | 'canine' | 'premolar' | 'molar' | 'wisdom';

/**
 * Each kind of tooth as it looks from the front, drawn upright for the upper
 * jaw on a 40 × 64 box: the roots at the top, tapering to their tips; the
 * crown below, toward the bite, with its real outline — a straight incisal
 * edge, a canine's point, a premolar's two cusps, a molar's three — and a
 * line of detail (the enamel's highlight, the grooves between cusps). The
 * lower jaw uses the same drawings flipped, so its crowns also face the bite.
 * Flat layers give it depth without gradients: `shade`, the crown's far side
 * turning away from the light; `edge`, the thin, faintly blue enamel at the
 * biting edge of a front tooth; `pulp`, the canal down each root.
 * `width` is the drawn width in px, so a molar reads wider than an incisor.
 */
const SHAPES: Record<
  ToothShapeKind,
  {
    crown: string;
    root: string;
    detail: string;
    shade: string;
    edge: string;
    pulp: string;
    width: number;
  }
> = {
  incisor: {
    root: 'M15 32 C14 21 16 9 20 1.5 C24 9 26 21 25 32 Z',
    crown:
      'M13 30 C11.8 30.6 11.3 32.5 11.3 34.5 C11 44 11.2 52 12.6 58 C13.6 61.6 16.2 62.8 20 62.8 C23.8 62.8 26.4 61.6 27.4 58 C28.8 52 29 44 28.7 34.5 C28.7 32.5 28.2 30.6 27 30 C22.5 31.6 17.5 31.6 13 30 Z',
    detail: 'M16.2 36 C15.6 44 15.7 51.5 16.6 57',
    shade: 'M25.5 33 C27.5 40 27.6 50 26 57.5 C25.4 60 24 61.6 22.5 62.2 C24.6 55 25 44 25.5 33 Z',
    edge: 'M12.4 56.5 C14 58.5 17 59.2 20 59.2 C23 59.2 26 58.5 27.6 56.5 C27 60.6 24.6 62.8 20 62.8 C15.4 62.8 13 60.6 12.4 56.5 Z',
    pulp: 'M20 7 L20 31',
    width: 36,
  },
  lateral: {
    root: 'M15.5 32 C14.5 22 16.5 10 20 3 C23.5 10 25.5 22 24.5 32 Z',
    crown:
      'M13.5 30 C12.3 30.6 11.8 32.4 11.8 34.4 C11.6 43 11.9 50.5 13.2 56 C14.2 59.8 16.6 61.3 20 61.3 C23.4 61.3 25.8 59.8 26.8 56 C28.1 50.5 28.4 43 28.2 34.4 C28.2 32.4 27.7 30.6 26.5 30 C22.3 31.5 17.7 31.5 13.5 30 Z',
    detail: 'M16.6 36 C16 43 16.1 50 17 55',
    shade:
      'M25.6 33 C27.4 40 27.4 49 26 55.5 C25.4 58.3 24.1 60 22.6 60.8 C24.6 54 25 43 25.6 33 Z',
    edge: 'M13 55 C14.6 57.2 17.3 57.9 20 57.9 C22.7 57.9 25.4 57.2 27 55 C26.2 59.4 23.6 61.3 20 61.3 C16.4 61.3 13.8 59.4 13 55 Z',
    pulp: 'M20 8.5 L20 31',
    width: 32,
  },
  canine: {
    root: 'M14.5 32 C13.5 19 16 6.5 20 0.5 C24 6.5 26.5 19 25.5 32 Z',
    crown:
      'M12.5 30 C11 31 10.4 33.8 10.4 37 C10.4 46 12 53 15 57.8 C16.9 60.8 18.5 63.2 20 63.8 C21.5 63.2 23.1 60.8 25 57.8 C28 53 29.6 46 29.6 37 C29.6 33.8 29 31 27.5 30 C22.9 31.6 17.1 31.6 12.5 30 Z',
    detail: 'M20 36 C19.6 44 19.7 52 20 60',
    shade: 'M26 33 C28.4 41 28 50 25.2 56 C23.8 59 22.4 61.6 21 63 C23.6 55 25.2 44 26 33 Z',
    edge: 'M15 57.8 C16.8 59 18.4 59.6 20 59.6 C21.6 59.6 23.2 59 25 57.8 C23.1 60.8 21.5 63.2 20 63.8 C18.5 63.2 16.9 60.8 15 57.8 Z',
    pulp: 'M20 5.5 L20 31',
    width: 38,
  },
  premolar: {
    root: 'M12 32 C11.8 21 13.8 10 17 3.5 C18.6 8.5 19.6 14.5 20 18.5 C20.4 14.5 21.4 8.5 23 3.5 C26.2 10 28.2 21 28 32 Z',
    crown:
      'M10 30 C8.2 31 7.2 34 7.2 38 C7.2 46 8.2 52.6 11.2 56.8 C13 59.4 15.2 60.2 17.1 58.8 C18.5 57.7 19.3 58.1 20 59.1 C20.7 58.1 21.5 57.7 22.9 58.8 C24.8 60.2 27 59.4 28.8 56.8 C31.8 52.6 32.8 46 32.8 38 C32.8 34 31.8 31 30 30 C23.8 31.7 16.2 31.7 10 30 Z',
    detail: 'M13.8 54.4 C16.6 52.2 23.4 52.2 26.2 54.4',
    shade: 'M28.5 33 C31 40 31 49 28.6 55 C27.6 57.4 26.4 58.8 25 59.4 C27.6 52 28.4 42 28.5 33 Z',
    edge: '',
    pulp: 'M17 9 C18 17 19 24 19.5 31 M23 9 C22 17 21 24 20.5 31',
    width: 40,
  },
  molar: {
    root: 'M6.5 32 C6 21.5 7.6 10.5 10.6 3.5 C13.2 9.5 15.2 19.5 16.6 32 Z M23.4 32 C24.8 19.5 26.8 9.5 29.4 3.5 C32.4 10.5 34 21.5 33.5 32 Z M16.6 32 C17.4 23 18.6 16 20 11.5 C21.4 16 22.6 23 23.4 32 Z',
    crown:
      'M5 30 C3.2 31 2.6 35 2.6 39 C2.6 47 3.6 53 6.6 57 C8.6 59.6 11.2 60.2 13.2 58.2 C14.6 56.9 15.6 57.6 16.6 59 C18 60.6 20 60.6 21.4 59 C22.6 57.6 23.8 56.9 25.4 58.2 C27.8 60.2 31 59.6 33.4 57 C36.4 53 37.4 47 37.4 39 C37.4 35 36.8 31 35 30 C27 31.9 13 31.9 5 30 Z',
    detail: 'M8.8 54.2 C12.6 51.4 16.6 52.2 20 54.2 C23.4 52.2 27.4 51.4 31.2 54.2',
    shade: 'M33 33 C36 40 36 49 33.4 55.4 C32.4 57.4 31 58.8 29.4 59.4 C32 52 33 42 33 33 Z',
    edge: '',
    pulp: 'M10.8 9 C12.4 17 14 25 14.8 31 M29.2 9 C27.6 17 26 25 25.2 31 M20 16 L20 31',
    width: 50,
  },
  wisdom: {
    root: 'M10.5 37 C10.8 29 13.5 21 17.5 15 C19.2 12.4 21 11 22 12.6 C23.1 14.4 22.6 17.7 22.3 20.2 C24.4 17.8 26.1 16.6 27.3 18.4 C29.1 21.2 29.6 29.4 29 37 Z',
    crown:
      'M9 35 C6.6 36.5 5.5 40.5 6 45 C6.5 50.5 8.6 55.4 12.4 57.6 C14.5 58.8 16.4 57.5 18.1 56.3 C20 54.9 21.1 56.9 23.1 57.8 C25.4 58.8 28.1 57.9 30.5 55.8 C33.7 53 34.4 48.1 34.4 43.2 C34.4 39.8 33.2 36.8 31.1 35.5 C24.1 37.3 15.8 37.1 9 35 Z',
    detail: 'M11.5 52.3 C14 50.5 17.2 50.3 19.3 51.9 C21.9 50.4 25.8 50 28.6 51.8',
    shade:
      'M29.5 38 C32.4 42.4 32.1 49.7 29.3 53.4 C28 55.3 26.5 56.6 24.9 57.6 C28.3 52.7 29.7 45 29.5 38 Z',
    edge: '',
    pulp: 'M20.4 16.2 C17.1 21.1 15.6 28.2 15.6 35.7 M26 21.8 C24.8 25.7 23.7 30.8 23.8 36.4',
    width: 40,
  },
};

/**
 * Where the lower teeth differ from the upper: the incisors are much
 * narrower; a premolar has a single root; a molar has two — one toward the
 * front, one toward the back — and is a little narrower.
 */
const LOWER: Partial<Record<ToothShapeKind, Partial<(typeof SHAPES)[ToothShapeKind]>>> = {
  incisor: { width: 27 },
  lateral: { width: 29 },
  canine: { width: 35 },
  premolar: {
    root: 'M14 32 C13.4 20 16 8.5 20 2.5 C24 8.5 26.6 20 26 32 Z',
    pulp: 'M20 8 L20 31',
    width: 37,
  },
  molar: {
    root: 'M6.5 32 C6 21 8.4 10 12 3.5 C14.8 10 16.8 20 17.8 32 Z M22.2 32 C23.2 20 25.2 10 28 3.5 C31.6 10 34 21 33.5 32 Z',
    pulp: 'M11.8 9 C13.4 17 15 25 15.6 31 M28.2 9 C26.6 17 25 25 24.4 31',
    width: 47,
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
  width: number;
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
    const shape = { ...SHAPES[kind], ...(quadrant >= 3 ? LOWER[kind] : {}) };
    // The viewer's left (the patient's right: 1x, 4x) leans one way, the other
    // side the other; the lower row is drawn flipped, so its sign turns over.
    const side = quadrant === 1 || quadrant === 3 ? -1 : 1;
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
      width: shape.width,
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
