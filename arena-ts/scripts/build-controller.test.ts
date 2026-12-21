#!/usr/bin/env node
/**
 * Prueft den BuildController:
 *
 * - mousedown zeigt nur die Vorschau (kein Bau)
 * - Mausrad im Zug wechselt nur das Teil (`didScrollWhileHolding`) und
 *   unterdrueckt **jeden** Bau-Befehl, auch beim Loslassen
 * - ohne Mausrad: Klick baut beim Loslassen, Halten ab 240 ms startet den Turbo
 * - neuer Klick nach der Auswahl baut wieder, mit dem aktuellen Blick
 *
 * Aufruf: pnpm test:controller
 */

import {
  BUILD_TURBO_DELAY_MS,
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
console.log('mousedown + Mausrad + mouseup: nur Auswahl, kein Bau-Befehl');
console.log('');

const downAt = 2000;
controller.beginStroke(downAt);

check('mousedown zeigt nur die Vorschau (kein Bau)', controller.wantsBuild(downAt) === false);
check('und markiert keine Mausrad-Drehung', controller.didScrollWhileHolding === false);

controller.cyclePiece(1); // Wand -> Boden, dabei Mausrad-Drehung

check('Mausrad wechselt das Bauteil', controller.pieceType === 'floor', controller.pieceType);
check('Mausrad-Drehung ist vermerkt', controller.didScrollWhileHolding === true);
check(
  'kein Bau kurz nach dem Druecken',
  controller.wantsBuild(downAt + 60) === false,
  'wantsBuild(+60)'
);
check(
  'kein Turbo-Bau nach 240 ms',
  controller.wantsBuild(downAt + BUILD_TURBO_DELAY_MS + 40) === false,
  'wantsBuild(+280)'
);
check(
  'kein Bau, auch wenn die Taste lange gehalten wird',
  controller.wantsBuild(downAt + 5000) === false,
  'wantsBuild(+5000)'
);
check(
  'kein Bau-Befehl beim Loslassen',
  controller.shouldBuildOnRelease() === false,
  'shouldBuildOnRelease()'
);

controller.endStroke();
check('nach dem Loslassen ist die Drehung vergessen', controller.didScrollWhileHolding === false);
check(
  'und es bleibt kein Bau offen',
  controller.shouldBuildOnRelease() === false && controller.wantsBuild(downAt + 6000) === false
);

// ---------------------------------------------------------------------------
console.log('');
console.log('Halten ohne Mausrad: Turbo erst nach 240 ms');
console.log('');

const holdAt = 3000;
controller.beginStroke(holdAt);
check(
  'vor 240 ms wird nicht gebaut',
  controller.wantsBuild(holdAt + BUILD_TURBO_DELAY_MS - 1) === false,
  `wantsBuild(+${BUILD_TURBO_DELAY_MS - 1})`
);
check(
  'nach 240 ms startet der Turbo',
  controller.wantsBuild(holdAt + BUILD_TURBO_DELAY_MS) === true,
  `wantsBuild(+${BUILD_TURBO_DELAY_MS})`
);

controller.markBuilt();
check(
  'nach dem Platzieren kommt kein zweiter Auftrag aus der Verzoegerung',
  controller.wantsBuild(holdAt + 500) === false
);
check('und beim Loslassen wird nicht doppelt gebaut', controller.shouldBuildOnRelease() === false);
controller.endStroke();

// ---------------------------------------------------------------------------
console.log('');
console.log('Klick ohne Mausrad: baut beim Loslassen');
console.log('');

const clickAt = 4000;
controller.beginStroke(clickAt);
check('Klick unter 240 ms baut beim Loslassen', controller.shouldBuildOnRelease() === true);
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

check('neuer Klick ist wieder im Bau-Modus', controller.didScrollWhileHolding === false);
check(
  'und startet den Turbo nach 240 ms',
  controller.wantsBuild(againAt + BUILD_TURBO_DELAY_MS) === true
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
