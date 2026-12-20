#!/usr/bin/env node
/**
 * Prueft die Bau-Blueprints deterministisch:
 * TURTLE_BOX (vier Waende + Dach), ARCHITEKT_FORTRESS (drei Stuetzwande,
 * Rampe, Tor auf y > 2, Plattform und drei Bruestungen), den 220-ms-Takt und
 * die schrittweise Konstruktion ueber das echte BuildingSystem.
 *
 * Aufruf: pnpm test:blueprint
 */

import { GRID_CELLS_HALF, isGridInsideArena } from '../shared/building/BuildingConfig.ts';
import { WORLD } from '../shared/config/GameConfig.ts';
import { BuildingSystem } from '../server/src/building/BuildingSystem.ts';
import {
  BLUEPRINT_TACT_MS,
  BuildBlueprint,
  createArchitektFortress,
  createTurtleBox,
} from '../server/src/ai/BuildBlueprints.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const bot = { x: 0, y: 0, z: 0 };
const towardNorth = { x: 0, y: 0, z: -1 };

// --- Takt --------------------------------------------------------------
check('Takt ist 220 ms', BLUEPRINT_TACT_MS === 220, String(BLUEPRINT_TACT_MS));

// --- TURTLE_BOX --------------------------------------------------------
{
  const blueprint = createTurtleBox(bot);

  check('TURTLE_BOX hat fuenf Schritte', blueprint.steps.length === 5,
    String(blueprint.steps.length));
  check('TURTLE_BOX ist geschlossen (vier Waende)',
    blueprint.steps.slice(0, 4).every((step) => step.type === 'wall'),
    blueprint.steps.map((step) => step.type).join(','));
  check('TURTLE_BOX bekommt ein Dach', blueprint.steps[4].type === 'floor',
    blueprint.steps[4].type);
  check('Dach liegt eine Ebene hoeher', blueprint.steps[4].gridY === blueprint.steps[0].gridY + 1,
    `${blueprint.steps[0].gridY} -> ${blueprint.steps[4].gridY}`);
  check('Waende umschliessen die Bot-Zelle',
    blueprint.steps[0].gridZ === -1 &&
      blueprint.steps[1].gridZ === 1 &&
      blueprint.steps[2].gridX === -1 &&
      blueprint.steps[3].gridX === 1,
    blueprint.steps.slice(0, 4).map((step) => `(${step.gridX},${step.gridZ})`).join(' '));
  check('alle Felder liegen im Raster',
    blueprint.steps.every((step) => isGridInsideArena(step.gridX, step.gridY, step.gridZ)));

  check('Blueprint startet mit Schritt 0', blueprint.nextStep(0) === blueprint.steps[0]);
  check('direkt danach ist nichts faellig', blueprint.nextStep(100) === null);
  check('nach 220 ms kommt Schritt 1', blueprint.nextStep(BLUEPRINT_TACT_MS) === blueprint.steps[1]);
  check('Fortschritt ist 2 von 5', Math.abs(blueprint.progress - 2 / 5) < 1e-9,
    String(blueprint.progress));

  const rest = [];
  for (let now = BLUEPRINT_TACT_MS * 2; now <= BLUEPRINT_TACT_MS * 6; now += BLUEPRINT_TACT_MS) {
    const step = blueprint.nextStep(now);
    if (step) rest.push(step);
  }

  check('Rest der Sequenz laeuft durch', rest.length === 3, String(rest.length));
  check('Blueprint ist danach fertig', blueprint.done === true);
  check('fertiger Blueprint liefert nichts mehr', blueprint.nextStep(999999) === null);
}

// --- Takt wird eingehalten ---------------------------------------------
{
  const blueprint = createTurtleBox(bot);
  const times = [];

  for (let now = 0; now <= 2000; now += 10) {
    if (blueprint.nextStep(now)) times.push(now);
  }

  check('fuenf Schritte in zwei Sekunden', times.length === 5, String(times.length));
  check('Abstand zwischen den Schritten ist 220 ms',
    times.slice(1).every((time, index) => time - times[index] >= BLUEPRINT_TACT_MS),
    times.join(','));
}

// --- ARCHITEKT_FORTRESS: Aufbau ----------------------------------------
{
  const blueprint = createArchitektFortress(bot, towardNorth);

  check('Fortress hat acht Schritte', blueprint.steps.length === 8,
    String(blueprint.steps.length));
  check('drei Stuetzwande zuerst',
    blueprint.steps.slice(0, 3).every((step) => step.type === 'wall'),
    blueprint.steps.slice(0, 3).map((step) => step.type).join(','));
  check('danach die Rampe', blueprint.steps[3].type === 'ramp', blueprint.steps[3].type);
  check('Rampe zeigt zur Basis (hoch nach +Z, Rotation 180)',
    blueprint.steps[3].rotationY === 180, String(blueprint.steps[3].rotationY));
  check('Rampe liegt auf der Gegnerseite (Norden)',
    blueprint.steps[3].gridZ === -1 && blueprint.steps[3].gridX === 0,
    `(${blueprint.steps[3].gridX},${blueprint.steps[3].gridZ})`);
  check('Plattform ist ein Boden', blueprint.steps[4].type === 'floor', blueprint.steps[4].type);
  check('Plattform liegt eine Ebene hoeher',
    blueprint.steps[4].gridY === blueprint.steps[0].gridY + 1,
    `${blueprint.steps[0].gridY} -> ${blueprint.steps[4].gridY}`);
  check('drei Bruestungen oben',
    blueprint.steps.slice(5).every((step) => step.type === 'wall') && blueprint.steps.length === 8,
    blueprint.steps.slice(5).map((step) => step.type).join(','));
  check('Bruestungen stehen auf den Stuetzwanden',
    blueprint.steps.slice(5).every((step, index) =>
      step.gridX === blueprint.steps[index].gridX &&
      step.gridZ === blueprint.steps[index].gridZ &&
      step.gridY === blueprint.steps[index].gridY + 1),
    blueprint.steps.slice(5).map((step) => `(${step.gridX},${step.gridY},${step.gridZ})`).join(' '));
  check('die Gegnerseite bleibt oben offen',
    !blueprint.steps.some((step) => step.gridY === 1 && step.gridZ === -1));
  check('alle Felder liegen im Raster',
    blueprint.steps.every((step) => isGridInsideArena(step.gridX, step.gridY, step.gridZ)));
  check('Hochlauf-Route ist hinterlegt', (blueprint.climbRoute?.length ?? 0) >= 3,
    String(blueprint.climbRoute?.length));
  check('Tor oeffnet erst ueber y > 2', blueprint.gate?.ready({ x: 0, y: 2.5, z: 0 }) === true &&
    blueprint.gate?.ready({ x: 0, y: 1.2, z: 0 }) === false);
}

// --- ARCHITEKT_FORTRESS: Tor und schrittweise Konstruktion --------------
{
  const system = new BuildingSystem();
  const blueprint = createArchitektFortress(bot, towardNorth);
  const placed = [];
  const clocked = [];

  const tick = (now, botY) => {
    const step = blueprint.nextStep(now, { x: 0, y: botY, z: 0 });
    if (!step) return null;

    const result = system.place('bot-architekt', {
      type: step.type,
      gridX: step.gridX,
      gridY: step.gridY,
      gridZ: step.gridZ,
      rotationY: step.rotationY,
    });

    check(`Schritt "${step.label}" wird platziert`, result.ok === true,
      result.ok ? `#${placed.length + 1}` : String(result.reason));
    if (result.ok) {
      placed.push(step);
      clocked.push(now);
    }
    return step;
  };

  // Untere Etage: drei Stuetzwande und die Rampe
  tick(0, 0);
  tick(100, 0);
  check('innerhalb von 220 ms kommt kein zweites Teil', placed.length === 1, String(placed.length));

  tick(220, 0);
  tick(440, 0);
  tick(660, 0);
  check('nach vier Schritten stehen drei Waende und die Rampe', placed.length === 4,
    placed.map((step) => step.label).join(', '));

  // Tor: ohne Hoehe wird nicht weitergebaut
  check('unter y = 2 wartet der Blueprint', tick(880, 0) === null && blueprint.waiting === true);
  check('auch nach 1 s noch kein oberes Bauteil', tick(1880, 0) === null && placed.length === 4);
  check('der Blueprint ist noch nicht fertig', blueprint.done === false);

  // Bot ist hochgelaufen
  check('ueber y = 2 geht es weiter', tick(2100, 2.4) !== null);
  tick(2320, 2.4);
  tick(2540, 4.4);
  tick(2760, 4.4);

  check('insgesamt acht Teile gebaut', placed.length === 8, String(placed.length));
  check('Blueprint ist fertig', blueprint.done === true);
  check('kein Schritt doppelt belegt',
    placed.every((step, index) =>
      placed.every((other, otherIndex) =>
        index === otherIndex ||
        step.gridX !== other.gridX ||
        step.gridY !== other.gridY ||
        step.gridZ !== other.gridZ)));
  check('Bauteile im System stimmen', system.count === 8, String(system.count));
  check('Abstand zwischen den Schritten ist 220 ms',
    clocked.slice(1).every((time, index) => time - clocked[index] >= BLUEPRINT_TACT_MS),
    clocked.join(','));
  check('Bau-Reihenfolge: erst unten, dann oben',
    placed.slice(4).every((step) => step.gridY === 1) &&
      placed.slice(0, 4).every((step) => step.gridY === 0));
}

// --- Tor laeuft nach Timeout weiter ------------------------------------
{
  const blueprint = createArchitektFortress(bot, towardNorth);
  for (const time of [0, 220, 440, 660]) blueprint.nextStep(time, { x: 0, y: 0, z: 0 });

  check('Tor blockiert ohne Hoehe', blueprint.nextStep(880, { x: 0, y: 0, z: 0 }) === null);
  check('nach 5 s Timeout geht es trotzdem weiter',
    blueprint.nextStep(5900, { x: 0, y: 0, z: 0 }) !== null);
}

// --- Fortress an anderer Stelle und Richtung ---------------------------
{
  const east = createArchitektFortress({ x: 10, y: 0, z: 10 }, { x: 1, y: 0, z: 0 });
  check('Rampe nach Osten zeigt Rotation 90 (hoch nach -X)',
    east.steps[3].rotationY === 90 && east.steps[3].gridX === 4,
    `${east.steps[3].rotationY} @ x=${east.steps[3].gridX}`);

  const edge = createTurtleBox({ x: 27, y: 0, z: 27 });
  check('TURTLE_BOX am Arena-Rand bleibt im Raster',
    edge.steps.every((step) => isGridInsideArena(step.gridX, step.gridY, step.gridZ)));
  check('TURTLE_BOX am Rand baut keine Wand in die eigene Zelle',
    !edge.steps.some((step) => step.gridX === 7 && step.gridZ === 7 && step.gridY === 0),
    edge.steps.map((step) => `(${step.gridX},${step.gridY},${step.gridZ})`).join(' '));
  check('TURTLE_BOX am Rand behaelt die Innenwaende und das Dach',
    edge.steps.length >= 3 && edge.steps[edge.steps.length - 1].type === 'floor',
    edge.steps.map((step) => step.label).join(', '));

  // Festung am Suedrand der 120-m-Karte: Rampe und Hochlauf-Route muessen im
  // Raster bleiben (der Rand liegt jetzt bei 60 m, nicht mehr bei 28 m).
  const edgeFortress = createArchitektFortress({ x: 2.8, y: 0, z: -57.5 }, { x: 0, y: 0, z: -1 });
  check('Festung am Rand bleibt vollstaendig im Raster',
    edgeFortress.steps.every((step) => isGridInsideArena(step.gridX, step.gridY, step.gridZ)));
  check('Festung am Rand dreht die Rampe nach innen',
    edgeFortress.steps[3].gridZ >= -GRID_CELLS_HALF + 1,
    `Rampe bei z=${edgeFortress.steps[3].gridZ}`);
  check('Hochlauf-Route endet im Raster',
    (edgeFortress.climbRoute ?? []).every(
      (point) =>
        Math.abs(point.x) <= WORLD.halfSize - 1 && Math.abs(point.z) <= WORLD.halfSize - 1
    ),
    (edgeFortress.climbRoute ?? []).map((p) => `(${p.x.toFixed(1)},${p.z.toFixed(1)})`).join(' '));
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Blueprint-Pruefungen bestanden.');
}
