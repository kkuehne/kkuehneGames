/**
 * Prueft die kollisionsfreie Platzierung der Kompass-Labels.
 *
 * Aufruf: pnpm test:compass
 *
 * Die eigentliche Zeichenroutine braucht ein Canvas; die Platzierung ist
 * bewusst eine reine Funktion und laesst sich deshalb hier ohne Browser
 * pruefen.
 */

import {
  layoutCompassLabels,
  type CompassLabel,
} from '../client/src/ui/CompassHUD.ts';

const failures: string[] = [];

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`[OK  ] ${name}${detail ? ` -> ${detail}` : ''}`);
  } else {
    failures.push(name);
    console.log(`[FAIL] ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

const measure = (text: string): number => text.length * 6;

const near: CompassLabel = {
  x: 300,
  y: 3,
  text: 'Felsbogen 120 m',
  distance: 120,
  color: 'rgba(255, 236, 190, 0.95)',
};

const far: CompassLabel = {
  x: 306,
  y: 3,
  text: 'Felsbogen 480 m',
  distance: 480,
  color: 'rgba(255, 236, 190, 0.95)',
};

// 1. Zwei fast gleiche Positionen: nur der naechste Text bleibt.
const overlapping = layoutCompassLabels([far, near], 620, measure);
check(
  'bei Ueberlappung gewinnt der naechste Marker',
  overlapping.length === 1 && overlapping[0]?.label.distance === 120,
  `${overlapping.length} Label(s)`
);

// 2. Weit auseinander: beide Texte bleiben.
const spread = layoutCompassLabels(
  [near, { ...far, x: 520, text: '480 m', distance: 480 }],
  620,
  measure
);
check('weit auseinander bleiben beide Labels', spread.length === 2, `${spread.length} Labels`);

// 3. Am linken Rand wird der Text in den Canvas geklemmt.
const edge = layoutCompassLabels([{ ...near, x: -20, text: 'X 12 m' }], 620, measure);
check(
  'Label wird am Rand geklemmt',
  edge.length === 1 && edge[0]!.left >= 0,
  `links ${edge[0]?.left.toFixed(1) ?? '?'}`
);

// 4. Drei gestapelte Labels: nur das naechste zeigt Text.
const stack = layoutCompassLabels(
  [
    { ...near, distance: 300, text: 'C 300 m' },
    { ...near, distance: 100, text: 'A 100 m' },
    { ...near, distance: 200, text: 'B 200 m' },
  ],
  620,
  measure
);
check(
  'bei drei Markern bleibt genau der naechste Text',
  stack.length === 1 && stack[0]?.label.distance === 100,
  `${stack.length} Label(s)`
);

if (failures.length > 0) {
  console.error(`\n${failures.length} Kompass-Pruefung(en) fehlgeschlagen: ${failures.join(', ')}`);
  process.exit(1);
}

console.log('\nKompass-Labels weichen sich aus.');
