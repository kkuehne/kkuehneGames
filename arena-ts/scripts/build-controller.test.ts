#!/usr/bin/env node
/**
 * Prueft den BuildController:
 *
 * - Rechtsklick (mousedown) zeigt nur die Vorschau, gebaut wird beim mouseup
 * - Rechtsklick + Mausrad + mouseup baut das **neu gewaehlte** Teil
 * - Mittlere Maustaste (Mausrad halten) baut sofort und dann alle 85 ms
 * - neuer Zug nach der Auswahl baut wieder, mit dem aktuellen Blick
 *
 * Aufruf: pnpm test:controller
 */

import {
  BuildController,
  DEFAULT_BUILD_PIECE,
  TURBO_REPEAT_MS,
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
console.log('Rechtsklick: Vorschau an, Bau erst beim Loslassen');
console.log('');

const downAt = 2000;
controller.beginStroke(downAt);

check(
  'mousedown merkt keine Mausrad-Drehung (Bau beim Loslassen erlaubt)',
  controller.didScrollWhileRightHeld === false && controller.shouldBuildOnRelease() === true
);

controller.endStroke();
check(
  'mouseup ohne Scrollen: der Zug ist danach zu',
  controller.shouldBuildOnRelease() === false
);

// ---------------------------------------------------------------------------
console.log('');
console.log('Rechtsklick + Mausrad + mouseup: baut das neu gewaehlte Teil');
console.log('');

const scrollAt = 3000;
controller.beginStroke(scrollAt);
controller.cyclePiece(1); // Wand -> Boden, dabei Mausrad-Drehung

check('Mausrad wechselt das Bauteil', controller.pieceType === 'floor', controller.pieceType);
check('Mausrad-Drehung ist vermerkt (nur Info)', controller.didScrollWhileRightHeld === true);
check(
  'Loslassen baut das neu gewaehlte Teil',
  controller.shouldBuildOnRelease() === true && controller.pieceType === 'floor',
  'shouldBuildOnRelease()'
);

controller.endStroke();
check(
  'nach dem Loslassen ist der Zug zu',
  controller.shouldBuildOnRelease() === false && controller.didScrollWhileRightHeld === false
);

// ---------------------------------------------------------------------------
console.log('');
console.log('Mausrad halten: Turbo sofort, dann alle 85 ms');
console.log('');

const turboAt = 4000;
controller.beginTurbo(turboAt);

check('erster Turbo-Auftrag sofort (0 ms)', controller.turboWantsBuild(turboAt) === true);
check(
  'kein zweiter Auftrag nach 50 ms',
  controller.turboWantsBuild(turboAt + 50) === false,
  `turboWantsBuild(+50)`
);
check(
  'naechster Auftrag nach 85 ms',
  controller.turboWantsBuild(turboAt + TURBO_REPEAT_MS) === true,
  `turboWantsBuild(+${TURBO_REPEAT_MS})`
);
check(
  'und wieder 85 ms spaeter',
  controller.turboWantsBuild(turboAt + TURBO_REPEAT_MS * 2) === true,
  `turboWantsBuild(+${TURBO_REPEAT_MS * 2})`
);

controller.endTurbo();
check(
  'nach dem Loslassen kein weiterer Auftrag',
  controller.turboWantsBuild(turboAt + 5000) === false
);
check('und nichts mehr zum Bauen offen', controller.shouldBuildOnRelease() === false);

// ---------------------------------------------------------------------------
console.log('');
console.log('Neuer Zug nach der Auswahl');
console.log('');

// Tasten 1-3 im Bau-Zug: Bauteil statt Waffe
{
  const hotbarAt = 6500;
  controller.updateBuildState(true, 0, 0, hotbarAt);
  controller.beginStroke(hotbarAt);

  check(
    'Taste 1 waehlt die Wand',
    controller.selectPieceByIndex(0) === 'wall' && controller.pieceType === 'wall',
    controller.pieceType
  );
  check(
    'Taste 2 waehlt den Boden',
    controller.selectPieceByIndex(1) === 'floor' && controller.pieceType === 'floor',
    controller.pieceType
  );
  check(
    'Taste 3 waehlt die Rampe',
    controller.selectPieceByIndex(2) === 'ramp' && controller.pieceType === 'ramp',
    controller.pieceType
  );
  check(
    'Taste 4 ist keine Bau-Taste (bleibt der Waffe vorbehalten)',
    controller.selectPieceByIndex(3) === null && controller.pieceType === 'ramp',
    controller.pieceType
  );
  check(
    'Loslassen baut genau das gewaehlte Teil',
    controller.shouldBuildOnRelease() === true && controller.pieceType === 'ramp'
  );

  controller.endStroke();
  check('die Wahl bleibt danach gespeichert', controller.pieceType === 'ramp', controller.pieceType);
}

// ---------------------------------------------------------------------------
console.log('');
console.log('Neuer Zug nach der Auswahl');
console.log('');

const againAt = 5000;
// `pitch` zaehlt wie im InputController positiv nach unten
controller.updateBuildState(true, 40 * DEG, 0, againAt); // Blick nach unten
controller.choose('ramp');
controller.beginStroke(againAt);

check('neuer Klick ist wieder im Bau-Modus', controller.didScrollWhileRightHeld === false);
check('und baut beim Loslassen', controller.shouldBuildOnRelease() === true);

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

// ---------------------------------------------------------------------------
console.log('');
console.log('Bodenkontakt an der Kante: kurzer Puffer statt Flackern');
console.log('');

// An einer Deckkante faellt der Kontakt fuer einen Frame weg. Ohne Puffer
// meldet die Vorschau dort "kein Halt" und der Klick baut nichts.
{
  const latch = new BuildController();
  latch.updateBuildState(true, 0, 0, 9000);
  check('stehend: grounded', latch.grounded === true);

  latch.updateBuildState(false, 0, 0, 9060);
  check('ein Frame ohne Kontakt: gilt weiter als stehend', latch.grounded === true);

  latch.updateBuildState(false, 0, 0, 9200);
  check('nach 200 ms Fall: nicht mehr stehend', latch.grounded === false);
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle BuildController-Pruefungen bestanden.');
}
