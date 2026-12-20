#!/usr/bin/env node
/**
 * Prueft Explosions-Physik, dynamische Faesser und den BFS-Einsturz.
 *
 * Aufruf: pnpm test:impulse
 */

import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import { explosionImpulseAt } from '../shared/physics/ExplosionImpulse.ts';
import { BARREL } from '../shared/world/Barrels.ts';
import { GameState } from '../shared/schema/GameState.ts';
import { BuildingSystem } from '../server/src/building/BuildingSystem.ts';
import { BarrelSystem, type BarrelExplosion } from '../server/src/world/BarrelSystem.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: string): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

await PhysicsWorld.initialize();

// --- Reine Impulsformel --------------------------------------------------
console.log('');
console.log('-- Druckwelle --');

const up = explosionImpulseAt({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 6, 20);
const sideways = explosionImpulseAt({ x: 0, y: 0, z: 0 }, { x: 3, y: 0.2, z: 0 }, 6, 20);
const outside = explosionImpulseAt({ x: 0, y: 0, z: 0 }, { x: 6.1, y: 0, z: 0 }, 6, 20);

check('Zentrum schlaegt nach oben', up.y > up.x && up.y > 12, `y ${up.y.toFixed(1)}`);
check('seitlicher Treffer schiebt seitlich', Math.abs(sideways.x) > 2, `x ${sideways.x.toFixed(1)}`);
check('ausserhalb bleibt null', outside.magnitude === 0);
check(
  'Impuls faellt zum Rand hin ab',
  up.magnitude > sideways.magnitude,
  `${up.magnitude.toFixed(1)} > ${sideways.magnitude.toFixed(1)}`
);

// --- BFS-Einsturz --------------------------------------------------------
console.log('');
console.log('-- BFS-Einsturz --');

{
  const building = new BuildingSystem();

  const ground = building.place('tester', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0 }).piece!;
  const above = building.place('tester', { type: 'wall', gridX: 0, gridY: 1, gridZ: 0 }).piece!;

  const removed = building.damageById(ground.id, 999);
  check('die Stuetze wird zerstoert', removed.destroyed);

  const collapsed = building.collapseUnsupported();
  check(
    'ohne Stuetze faellt das Bauteil darueber',
    collapsed.length === 1 && collapsed[0]!.id === above.id,
    `${collapsed.length} eingestuerzt`
  );
  check('der Einsturz raeumt die Belegung', building.isFree(0, 1, 0));
}

{
  const building = new BuildingSystem();

  const groundA = building.place('tester', { type: 'wall', gridX: 4, gridY: 0, gridZ: 0 }).piece!;
  const wallA = building.place('tester', { type: 'wall', gridX: 4, gridY: 1, gridZ: 0 }).piece!;
  const groundB = building.place('tester', { type: 'wall', gridX: 5, gridY: 0, gridZ: 0 }).piece!;
  const floorB = building.place('tester', { type: 'floor', gridX: 5, gridY: 1, gridZ: 0 }).piece!;

  check('eine verbundene Struktur steht', building.count === 4 && Boolean(wallA && floorB));

  // Eine der beiden Stuetzen faellt weg - der Rest haengt noch an der anderen.
  building.damageById(groundB.id, 999);
  const afterOne = building.collapseUnsupported();
  check(
    'die zweite Stuetze haelt die Struktur',
    afterOne.length === 0 && building.getById(floorB.id) !== undefined,
    `${afterOne.length} eingestuerzt`
  );

  // Jetzt faellt auch die letzte Bodenverbindung weg.
  building.damageById(groundA.id, 999);
  const afterBoth = building.collapseUnsupported();
  check(
    'ohne jede Bodenverbindung faellt alles',
    afterBoth.length === 2,
    `${afterBoth.map((piece) => piece.id).join(', ')}`
  );
}

{
  const building = new BuildingSystem();

  const ramp = building.place('tester', { type: 'ramp', gridX: 10, gridY: 0, gridZ: 0 }).piece!;
  const upper = building.place('tester', { type: 'floor', gridX: 11, gridY: 1, gridZ: 0 }).piece!;

  check('Rampe traegt die naechste Platte', building.count === 2);
  building.damageById(ramp.id, 999);
  const collapsed = building.collapseUnsupported();
  check(
    'Rampe weg -> Platte stuerzt ein',
    collapsed.some((piece) => piece.id === upper.id),
    `${collapsed.length} eingestuerzt`
  );
}

// --- Dynamische Faesser --------------------------------------------------
console.log('');
console.log('-- Dynamische Faesser --');

{
  const physics = new PhysicsWorld();
  physics.addArenaFloor(80);

  const state = new GameState();
  const barrels = new BarrelSystem(state, physics);
  const blasts: BarrelExplosion[] = [];
  barrels.onExplode = (blast) => blasts.push(blast);

  barrels.reset([
    { id: 'barrel-a', x: 0, y: 0.1, z: 0, note: 'test' },
    { id: 'barrel-b', x: 1.2, y: 0.1, z: 0, note: 'test' },
    { id: 'barrel-c', x: 5.9, y: 0.1, z: 0, note: 'test' },
  ]);

  check('drei Faesser im Schema', state.barrels.size === 3, `${state.barrels.size}`);

  // Erst fallen lassen, damit die Koerper auf dem Boden liegen
  for (let step = 0; step < 30; step += 1) physics.step(1 / 60);
  barrels.update();

  const a = state.barrels.get('barrel-a')!;
  check('ein Fass ruht auf dem Boden', Math.abs(a.y - BARREL.halfHeight) < 0.15, `y ${a.y.toFixed(2)}`);

  const cBefore = state.barrels.get('barrel-c')!.x;
  barrels.damage('barrel-a', BARREL.hp + 1, 'tester');

  check(
    'das getroffene Fass explodiert',
    blasts.some((blast) => blast.id === 'barrel-a'),
    `${blasts.length} Explosionen`
  );
  check(
    'die Kette zuendet das Nachbarfass',
    blasts.some((blast) => blast.id === 'barrel-b'),
    blasts.map((blast) => blast.id).join(', ')
  );
  check('explodierte Faesser verschwinden aus dem Schema', !state.barrels.has('barrel-a'));

  // Das dritte Fass liegt ausserhalb der Kettenzuendung, bekommt aber Impuls.
  for (let step = 0; step < 40; step += 1) physics.step(1 / 60);
  barrels.update();
  const cAfter = state.barrels.get('barrel-c')?.x ?? Number.NaN;
  check(
    'die Druckwelle schleudert das ferne Fass weg',
    Number.isFinite(cAfter) && Math.abs(cAfter - cBefore) > 0.1,
    `${cBefore.toFixed(2)} -> ${cAfter.toFixed(2)}`
  );
}

console.log('');
if (failures.length > 0) {
  console.log(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Pruefungen fuer Impulse, Faesser und Einsturz bestanden.');
