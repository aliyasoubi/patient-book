import type { TranslateService } from '@ngx-translate/core';

import { chartQuadrants, positionOf, toothName, WISDOM_POSITION } from './teeth';
import drawings from './tooth-drawings.json';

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
const BOX_HEIGHT = drawings.boxHeight;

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
 *
 * The drawings are data (`tooth-drawings.json`) because the front page's chart
 * (`public/landing/landing.js`) draws the same teeth: the build serves it the
 * same file (`angular.json`, assets), so the two cannot drift apart.
 */
const UPPER: Record<number, ToothDrawing> = drawings.upper;
const LOWER: Record<number, ToothDrawing> = drawings.lower;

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
