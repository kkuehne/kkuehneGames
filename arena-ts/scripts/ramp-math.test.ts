#!/usr/bin/env node
/**
 * Prueft die Rampen- und Flaechenmathematik des Bau-Systems.
 * Reine Rechnung, kein Server, kein Browser.
 *
 * Aufruf: pnpm test:ramp
 */

import {
  GRID_SIZE,
  FLOOR_THICKNESS,
} from '../shared/building/BuildingConfig.ts';
import {
  SNAP_DOWN_DISTANCE,
  STEP_HEIGHT,
  pieceSurfaceHeight,
  piecesGroundHeight,
  sampleBuildingSurface,
  type PlacedPiece,
} from '../shared/building/BuildingMath.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function near(actual, expected, tolerance = 0.001) {
  return Math.abs(actual - expected) <= tolerance;
}

const ramp: PlacedPiece = { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 };
const floor: PlacedPiece = { type: 'floor', gridX: 2, gridY: 0, gridZ: 0, rotationY: 0 };
const wall: PlacedPiece = { type: 'wall', gridX: -2, gridY: 0, gridZ: 0, rotationY: 0 };

console.log('Rampen-Mathematik');
console.log('');

// Rampe bei rotation 0 steigt von +Z (unten) nach -Z (oben)
const lowEdge = pieceSurfaceHeight(ramp, 0, 2);
const middle = pieceSurfaceHeight(ramp, 0, 0);
const highEdge = pieceSurfaceHeight(ramp, 0, -2);

check('tiefe Kante liegt auf dem Boden', near(lowEdge, 0), String(lowEdge));
check('Mitte liegt bei halber Hoehe', near(middle, GRID_SIZE / 2), String(middle));
check('hohe Kante liegt eine Rasterhoehe hoeher', near(highEdge, GRID_SIZE), String(highEdge));
check('Verlauf ist monoton steigend', lowEdge < middle && middle < highEdge);

// gleichmaessige Steigung: 45 Grad heisst gleiche Schritte wie Bewegung
const steps = [];
for (let z = 1.5; z >= -1.5; z -= 0.5) steps.push(pieceSurfaceHeight(ramp, 0, z));
let evenly = true;
for (let i = 1; i < steps.length; i += 1) {
  const delta = steps[i] - steps[i - 1];
  if (!near(delta, 0.5, 0.01)) evenly = false;
}
check('Steigung ist gleichmaessig (0,5 Hoehe je 0,5 Weg)', evenly, steps.map((s) => s.toFixed(2)).join(' / '));

// ausserhalb: keine Flaeche
check('ausserhalb der Rampe gibt es keine Flaeche', pieceSurfaceHeight(ramp, 0, 3) === null);
check('seitlich daneben gibt es keine Flaeche', pieceSurfaceHeight(ramp, 5, 0) === null);

// Wand bietet keine begehbare Flaeche
check('Wand ist keine begehbare Flaeche', pieceSurfaceHeight(wall, -8, 0) === null);

// Boden
check('Boden liegt auf seiner Dicke', near(pieceSurfaceHeight(floor, 8, 0), FLOOR_THICKNESS));

// Drehung: bei 90 Grad steigt die Rampe entlang -X (wie das gedrehte Modell)
const rampRotated: PlacedPiece = { ...ramp, rotationY: 90 };
const rotatedLow = pieceSurfaceHeight(rampRotated, 1.9, 0);
const rotatedHigh = pieceSurfaceHeight(rampRotated, -1.9, 0);
check('gedrehte Rampe steigt entlang der X-Achse (passend zum Modell)',
  rotatedLow !== null && rotatedHigh !== null && rotatedLow < rotatedHigh,
  `${rotatedLow?.toFixed(2)} < ${rotatedHigh?.toFixed(2)}`);

// 180 Grad: hohe Kante auf der anderen Seite
const rampHalfTurn: PlacedPiece = { ...ramp, rotationY: 180 };
check('180 Grad dreht die Steigung um',
  near(pieceSurfaceHeight(rampHalfTurn, 0, 2), GRID_SIZE) && near(pieceSurfaceHeight(rampHalfTurn, 0, -2), 0),
  `${pieceSurfaceHeight(rampHalfTurn, 0, 2)?.toFixed(2)} / ${pieceSurfaceHeight(rampHalfTurn, 0, -2)?.toFixed(2)}`);

// Hoechste Flaeche aus mehreren Bauteilen
const stacked: PlacedPiece[] = [
  floor,
  { type: 'floor', gridX: 2, gridY: 1, gridZ: 0, rotationY: 0 },
];
check('hoechste Flaeche gewinnt',
  near(piecesGroundHeight(stacked, 8, 0), FLOOR_THICKNESS + GRID_SIZE),
  String(piecesGroundHeight(stacked, 8, 0)));

console.log('');
console.log('Stufen und Kleben');
console.log('');

// Von unten an die hohe Kante: blockiert, kein Hochteleportieren
const blockedSample = sampleBuildingSurface([ramp], 0, -1.9, 0, STEP_HEIGHT, 0.33);
check('hohe Rampenkante blockiert von unten', blockedSample.blocked === true, JSON.stringify(blockedSample));
check('blockierte Stelle liefert keine Hoehe', near(blockedSample.height, 0), String(blockedSample.height));

// Auf halber Hoehe stehend: Oberflaeche ist erreichbar
const onRamp = sampleBuildingSurface([ramp], 0, 0, 2, STEP_HEIGHT, 0.33);
check('auf der Rampe stehend ist die Flaeche erreichbar',
  onRamp.blocked === false && near(onRamp.height, 2),
  JSON.stringify(onRamp));

// Kleine Stufe ist erlaubt
const smallStep = sampleBuildingSurface([floor], 8, 0, 0, STEP_HEIGHT, 0.33);
check('kleine Stufe (Boden) ist ersteigbar',
  smallStep.blocked === false && near(smallStep.height, FLOOR_THICKNESS),
  JSON.stringify(smallStep));

// Grosse Stufe ist verboten
const bigStep = sampleBuildingSurface([{ type: 'floor', gridX: 2, gridY: 1, gridZ: 0, rotationY: 0 }],
  8, 0, 0, STEP_HEIGHT, 0.33);
check('Boden eine Etage hoeher ist nicht ersteigbar', bigStep.blocked === true, JSON.stringify(bigStep));

// Fallen auf die Rampe von oben
const falling = sampleBuildingSurface([ramp], 0, 0, 5, STEP_HEIGHT, 0.33);
check('von oben landet man auf der Rampe',
  falling.blocked === false && near(falling.height, 2),
  JSON.stringify(falling));

check('Kleb-Distanz ist groesser als eine Stufe', SNAP_DOWN_DISTANCE > STEP_HEIGHT,
  `${SNAP_DOWN_DISTANCE} > ${STEP_HEIGHT}`);

// Bergab: Hoehe nimmt gleichmaessig ab, Kleben verhindert Huepfen
const downhill = [];
for (let z = -1.5; z <= 1.5; z += 0.5) downhill.push(pieceSurfaceHeight(ramp, 0, z));
let descending = true;
for (let i = 1; i < downhill.length; i += 1) {
  if (downhill[i] > downhill[i - 1]) descending = false;
}
check('bergab faellt die Flaeche gleichmaessig', descending, downhill.map((s) => s.toFixed(2)).join(' / '));

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Pruefungen bestanden. Rampen laufen sich fluessig.');
}
