#!/usr/bin/env node
/**
 * Prueft den BuildController:
 *
 * - Schonzeit (160 ms) nach dem Rechtsklick: Vorschau sofort, Bauen spaeter
 * - Mausrad im Zug = reine Auswahl (kein Bau-Befehl, auch nicht beim Loslassen)
 * - schneller Klick baut beim Loslassen genau einmal
 * - neuer Klick nach der Auswahl baut wieder, mit dem aktuellen Blick
 *
 * Aufruf: pnpm test:controller
 */

import {
  BUILD_GRACE_MS,
  BuildController,
  DEFAULT_BUILD_PIECE,
} from '../client/src/building/BuildController.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(
    `[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`
  );
  if (!condition) failures.push(label);
}

const DEG = Math.PI / 180;
const controller = new BuildController();

// Ausgangslage: steht fest, Blick gerade, Standard-Teil (Wand)
controller.updateBuildState(true, 0, 0, 1000);
check('Start-Teil ist die Wand', controller.pieceType === DEFAULT_BUILD_PIECE, controller.pieceType);

// ---------------------------------------------------------------------------
console.log('');
console.log('Mausrad im Zug: nur Auswahl, kein Bau');
console.log('');

const downAt = 2000;
controller.beginStroke(downAt);
controller.cyclePiece(1); // Wand -> Boden, dabei Auswahl-Modus

check('Mausrad wechselt das Bauteil', controller.pieceType === 'floor', controller.pieceType);
check('Auswahl-Modus ist an', controller.isSelectingPiece === true);
check(
  'kein Bau in der Schonzeit',
  controller.wantsBuild(downAt + 50) === false,
  'wantsBuild(2050)'
);
check(
  'kein Bau nach Ablauf der Schonzeit',
  controller.wantsBuild(downAt + BUILD_GRACE_MS + 40) === false,
  'wantsBuild(2200)'
);
check(
  'kein Bau, auch wenn die Taste lange gehalten wird',
  controller.wantsBuild(downAt + 5000) === false,
  'wantsBuild(7000)'
);
check(
  'kein Bau-Befehl beim Loslassen',
  controller.shouldBuildOnRelease() === false,
  'shouldBuildOnRelease()'
);

controller.endStroke();
check('nach dem Loslassen ist der Auswahl-Modus aus', controller.isSelectingPiece === false);

// ---------------------------------------------------------------------------
console.log('');
console.log('Schonzeit beim reinen Halten (ohne Mausrad)');
console.log('');

const holdAt = 3000;
controller.beginStroke(holdAt);
check(
  'vor 160 ms wird nicht gebaut',
  controller.wantsBuild(holdAt + BUILD_GRACE_MS - 1) === false,
  `wantsBuild(${holdAt + BUILD_GRACE_MS - 1})`
);
check(
  'nach 160 ms wird gebaut',
  controller.wantsBuild(holdAt + BUILD_GRACE_MS) === true,
  `wantsBuild(${holdAt + BUILD_GRACE_MS})`
);

controller.markBuilt();
check(
  'nach dem Platzieren kommt kein zweiter Auftrag aus der Schonzeit',
  controller.wantsBuild(holdAt + 500) === false
);
check(
  'und beim Loslassen wird nicht doppelt gebaut',
  controller.shouldBuildOnRelease() === false
);
controller.endStroke();

// ---------------------------------------------------------------------------
console.log('');
console.log('Schneller Klick');
console.log('');

const clickAt = 4000;
controller.beginStroke(clickAt);
check('Klick unter 160 ms baut beim Loslassen', controller.shouldBuildOnRelease() === true);
controller.endStroke();
check(
  'nach dem Loslassen ist nichts mehr offen',
  controller.shouldBuildOnRelease() === false && controller.wantsBuild(clickAt + 1000) === false
);

// ---------------------------------------------------------------------------
console.log('');
console.log('Neuer Klick nach der Auswahl');
console.log('');

const againAt = 5000;
// `pitch` zaehlt wie im InputController positiv nach unten
controller.updateBuildState(true, 40 * DEG, 0, againAt); // Blick nach unten
controller.choose('ramp');
controller.beginStroke(againAt);

check('neuer Klick ist wieder im Bau-Modus', controller.isSelectingPiece === false);
check(
  'und baut nach der Schonzeit',
  controller.wantsBuild(againAt + BUILD_GRACE_MS) === true
);

const rampAim = controller.computeAim({ x: 0, y: 8, z: 0 } as never, 0, 40 * DEG);
check(
  'Rampe: der aktuelle Blick zaehlt (25-Grad-Regel, runter)',
  rampAim.descend === true,
  `descend ${rampAim.descend}`
);
controller.endStroke();

// Boden/Wand brauchen die Hysterese (140 ms Haltezeit) - danach ebenfalls runter
controller.choose('floor');
controller.updateBuildState(true, 40 * DEG, 0, 6000);
controller.updateBuildState(true, 40 * DEG, 0, 6200);
controller.beginStroke(6200);

const floorAim = controller.computeAim({ x: 0, y: 8, z: 0 } as never, 0, 40 * DEG);
check(
  'Boden: nach 200 ms Blick nach unten wird ebenfalls runtergebaut',
  floorAim.descend === true,
  `descend ${floorAim.descend}`
);
controller.endStroke();

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle BuildController-Pruefungen bestanden.');
}
