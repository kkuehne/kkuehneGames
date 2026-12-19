#!/usr/bin/env node
/**
 * Prueft die Bau-Blueprints deterministisch:
 * DEFENSIVE_BOX liefert fuenf Felder in der richtigen Reihenfolge,
 * der 250-ms-Takt wird eingehalten und HIGHGROUND_RAMP endet mit einer
 * Deckungswand. Ausserdem: alle Felder liegen im erlaubten Raster.
 *
 * Aufruf: pnpm test:blueprint
 */

import { isGridInsideArena } from '../shared/building/BuildingConfig.ts';
import {
  BLUEPRINT_TACT_MS,
  BuildBlueprint,
  createDefensiveBox,
  createHighgroundRamp,
} from '../server/src/ai/BuildBlueprints.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const bot = { x: 0, y: 0, z: 0 };
const towardNorth = { x: 0, y: 0, z: -1 };

// --- DEFENSIVE_BOX ------------------------------------------------------
{
  const blueprint = createDefensiveBox(bot, towardNorth);

  check('DEFENSIVE_BOX hat fuenf Schritte', blueprint.steps.length === 5,
    String(blueprint.steps.length));
  check('Schritt 1 ist der Boden', blueprint.steps[0].type === 'floor', blueprint.steps[0].type);
  check('Schritt 2 und 3 sind Waende',
    blueprint.steps[1].type === 'wall' && blueprint.steps[2].type === 'wall',
    `${blueprint.steps[1].type}/${blueprint.steps[2].type}`);
  check('Schritt 4 ist die Frontwand', blueprint.steps[3].type === 'wall', blueprint.steps[3].type);
  check('Schritt 5 ist das Dach', blueprint.steps[4].type === 'floor', blueprint.steps[4].type);
  check('Dach liegt eine Ebene hoeher', blueprint.steps[4].gridY === blueprint.steps[0].gridY + 1,
    `${blueprint.steps[0].gridY} -> ${blueprint.steps[4].gridY}`);
  check('alle Felder liegen im Raster',
    blueprint.steps.every((step) => isGridInsideArena(step.gridX, step.gridY, step.gridZ)));

  check('Blueprint startet mit Schritt 0', blueprint.nextStep(0) === blueprint.steps[0]);
  check('direkt danach ist nichts faellig', blueprint.nextStep(100) === null);
  check('nach 250 ms kommt Schritt 1', blueprint.nextStep(BLUEPRINT_TACT_MS) === blueprint.steps[1]);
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
  const blueprint = createDefensiveBox(bot, { x: -1, y: 0, z: 0 });
  let issued = 0;

  for (let now = 0; now <= 2000; now += 50) {
    if (blueprint.nextStep(now)) issued += 1;
  }

  check('in 2 s laufen alle fuenf Schritte durch', issued === 5, String(issued));

  const steps = Array.from({ length: 8 }, (_, index) => ({
    type: 'wall',
    gridX: 0,
    gridY: 0,
    gridZ: 0,
    rotationY: 0,
    label: `Schritt ${index}`,
  }));
  const long = new BuildBlueprint('DEFENSIVE_BOX', steps);
  const times: number[] = [];

  for (let now = 0; now <= 2000; now += 10) {
    if (long.nextStep(now)) times.push(now);
  }

  check('acht Schritte in zwei Sekunden', times.length === 8, String(times.length));
  check('Abstand zwischen den Schritten ist 250 ms',
    times.slice(1).every((time, index) => time - times[index] >= BLUEPRINT_TACT_MS),
    times.join(','));
}

// --- HIGHGROUND_RAMP ---------------------------------------------------
{
  const blueprint = createHighgroundRamp(bot, towardNorth);

  check('HIGHGROUND_RAMP startet mit einer Rampe', blueprint.steps[0].type === 'ramp',
    blueprint.steps[0].type);
  check('HIGHGROUND_RAMP endet mit einer Wand',
    blueprint.steps[blueprint.steps.length - 1].type === 'wall',
    blueprint.steps[blueprint.steps.length - 1].type);
  check('Deckungswand liegt ueber der Rampe',
    blueprint.steps[blueprint.steps.length - 1].gridY > blueprint.steps[0].gridY,
    `${blueprint.steps[0].gridY} -> ${blueprint.steps[blueprint.steps.length - 1].gridY}`);
  check('Rampe zeigt nach Norden (Rotation 0)', blueprint.steps[0].rotationY === 0,
    String(blueprint.steps[0].rotationY));
  check('Rampe liegt in Richtung des Gegners (Nord)',
    blueprint.steps[0].gridZ < 0 || blueprint.steps[0].gridX < 0,
    `(${blueprint.steps[0].gridX}, ${blueprint.steps[0].gridZ})`);
  check('HIGHGROUND_RAMP bleibt im Raster',
    blueprint.steps.every((step) => isGridInsideArena(step.gridX, step.gridY, step.gridZ)));

  const east = createHighgroundRamp({ x: 10, y: 0, z: 10 }, { x: 1, y: 0, z: 0 });
  check('Rampe nach Osten zeigt Rotation 270', east.steps[0].rotationY === 270,
    String(east.steps[0].rotationY));
}

// --- Rand der Arena ----------------------------------------------------
{
  const edge = createDefensiveBox({ x: 27, y: 0, z: 27 }, { x: 1, y: 0, z: 0 });
  check('Blueprint am Arena-Rand bleibt im Raster',
    edge.steps.every((step) => isGridInsideArena(step.gridX, step.gridY, step.gridZ)));
  check('Blueprint am Rand liefert trotzdem fuenf Schritte', edge.steps.length === 5,
    String(edge.steps.length));
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Blueprint-Pruefungen bestanden.');
}
