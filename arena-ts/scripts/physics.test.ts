#!/usr/bin/env node
/**
 * Prueft die Rapier-Physik: Rampe hochlaufen, unter der Rampe hindurchlaufen,
 * an Waenden abrutschen, Fallen und Raycasts.
 *
 * Aufruf: pnpm test:physics
 */

import { GRID_SIZE } from '../shared/building/BuildingConfig.ts';
import { PLAYER } from '../shared/config/GameConfig.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import { explosionReaches } from '../server/src/projectiles/ProjectilePhysics.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const DELTA = 1 / 60;

/** Figur einen Schritt bewegen; Schwerkraft wie im Client (nur in der Luft). */
function stepCharacter(physics, handle, velocity, input, jump = false) {
  const speed = PLAYER.moveSpeed;
  let vy = velocity.y;

  if (jump && velocity.grounded) vy = PLAYER.jumpSpeed;

  if (velocity.grounded && vy <= 0) {
    vy = 0;
  } else {
    vy += PLAYER.gravity * DELTA;
  }

  const result = physics.moveCharacter(handle, {
    x: input.x * speed * DELTA,
    y: vy * DELTA,
    z: input.z * speed * DELTA,
  });

  physics.step(DELTA);

  velocity.y = result.grounded && vy <= 0 ? 0 : vy;
  velocity.grounded = result.grounded;

  return result;
}

/** Rampe in Feld 0/0/0: steigt von +Z (unten) nach -Z (oben) auf 4 Einheiten. */
const rampPiece = { type: 'ramp', gridX: 0, gridY: 0, gridZ: 0, rotationY: 0 };

await PhysicsWorld.initialize();
check('Rapier ist initialisiert', PhysicsWorld.isInitialized === true);

// --- Rampe hochlaufen ---------------------------------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  physics.addBuildingPiece('ramp-1', rampPiece);

  // am tiefen Ende starten und in -Z-Richtung laufen
  const character = physics.createCharacter({ x: 0, z: 2.5, feetY: 0, ownerId: 'tester' });
  const velocity = { y: 0, grounded: false };

  let highest = 0;
  for (let tick = 0; tick < 180; tick += 1) {
    const result = stepCharacter(physics, character, velocity, { x: 0, z: -1 });
    highest = Math.max(highest, result.y);
    if (result.y > GRID_SIZE - 0.4) break;
  }

  check('Figur laeuft die Rampe hoch', highest > GRID_SIZE - 0.6, `max y = ${highest.toFixed(2)}`);
  check('Figur steht am Ende auf der Rampe', velocity.grounded === true);

  physics.dispose();
}

// --- Unter einer erhoehten Rampe hindurchlaufen ------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  // Rampe eine Etage hoeher: darunter ist der Boden frei begehbar
  physics.addBuildingPiece('ramp-high', { ...rampPiece, gridY: 1 });

  const character = physics.createCharacter({ x: 0, z: -3.5, feetY: 0, ownerId: 'tester' });
  const velocity = { y: 0, grounded: false };

  let reachedZ = -3.5;
  let maxY = 0;
  for (let tick = 0; tick < 150; tick += 1) {
    const result = stepCharacter(physics, character, velocity, { x: 0, z: 1 });
    reachedZ = Math.max(reachedZ, result.z);
    maxY = Math.max(maxY, result.y);
  }

  check('Figur laeuft unter der Rampe hindurch', reachedZ > 1.5, `z = ${reachedZ.toFixed(2)}`);
  check('dabei bleibt sie am Boden', maxY < 0.6, `max y = ${maxY.toFixed(2)}`);

  physics.dispose();
}

// --- Flache Rampe: Kapsel stoesst an die Unterseite --------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  physics.addBuildingPiece('ramp-1', rampPiece);

  const character = physics.createCharacter({ x: 0, z: -3.5, feetY: 0, ownerId: 'tester' });
  const velocity = { y: 0, grounded: false };

  let reachedZ = -3.5;
  for (let tick = 0; tick < 150; tick += 1) {
    const result = stepCharacter(physics, character, velocity, { x: 0, z: 1 });
    reachedZ = Math.max(reachedZ, result.z);
  }

  check('flache Rampe stoppt die Kapsel an der Unterseite', reachedZ < 0.5 && reachedZ > -2,
    `z = ${reachedZ.toFixed(2)}`);

  physics.dispose();
}

// --- Wand blockiert -----------------------------------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  physics.addBuildingPiece('wall-1', { type: 'wall', gridX: 0, gridY: 0, gridZ: -1, rotationY: 0 });

  const character = physics.createCharacter({ x: 0, z: 0, feetY: 0, ownerId: 'tester' });
  const velocity = { y: 0, grounded: false };

  let reachedZ = 0;
  for (let tick = 0; tick < 120; tick += 1) {
    const result = stepCharacter(physics, character, velocity, { x: 0, z: -1 });
    reachedZ = Math.min(reachedZ, result.z);
  }

  check('Wand stoppt die Figur', reachedZ > -3.9, `z = ${reachedZ.toFixed(2)} (Wand bei -4)`);

  physics.dispose();
}

// --- Fallen und Landen --------------------------------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();

  const character = physics.createCharacter({ x: 0, z: 0, feetY: 6, ownerId: 'tester' });
  const velocity = { y: 0, grounded: false };

  let landedY = 6;
  for (let tick = 0; tick < 240; tick += 1) {
    const result = stepCharacter(physics, character, velocity, { x: 0, z: 0 });
    landedY = result.y;
    if (velocity.grounded) break;
  }

  check('Figur faellt und landet auf dem Boden', Math.abs(landedY) < 0.05, `y = ${landedY.toFixed(3)}`);

  physics.dispose();
}

// --- Sprung -------------------------------------------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();

  const character = physics.createCharacter({ x: 0, z: 0, feetY: 0, ownerId: 'tester' });
  const velocity = { y: 0, grounded: false };

  // erst erden
  for (let tick = 0; tick < 20; tick += 1) stepCharacter(physics, character, velocity, { x: 0, z: 0 });

  let highest = 0;
  for (let tick = 0; tick < 90; tick += 1) {
    const result = stepCharacter(physics, character, velocity, { x: 0, z: 0 }, tick === 0);
    highest = Math.max(highest, result.y);
  }

  check('Sprung hebt die Figur an', highest > 1.0, `max y = ${highest.toFixed(2)}`);
  check('Figur landet wieder', Math.abs(velocity.y) < 0.01, `vy = ${velocity.y.toFixed(2)}`);

  physics.dispose();
}

// --- Raycast ------------------------------------------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  physics.addBuildingPiece('wall-1', { type: 'wall', gridX: 0, gridY: 0, gridZ: -1, rotationY: 0 });

  const hitWall = physics.raycast({ x: 0, y: 1.2, z: 0 }, { x: 0, y: 0, z: -1 }, 30, 'shooter');
  check('Raycast trifft die Wand', hitWall?.kind === 'piece' && hitWall.ownerId === 'wall-1',
    JSON.stringify(hitWall));

  const hitFloor = physics.raycast({ x: 0, y: 2, z: 0 }, { x: 0, y: -1, z: 0 }, 30);
  check('Raycast trifft den Boden', hitFloor?.kind === 'arena', hitFloor?.kind);

  const miss = physics.raycast({ x: 0, y: 20, z: 0 }, { x: 0, y: 1, z: 0 }, 10);
  check('Raycast nach oben trifft nichts', miss === null);

  // eigene Kapsel wird ausgeblendet
  const character = physics.createCharacter({ x: 0, z: 3, feetY: 0, ownerId: 'shooter' });
  const selfHit = physics.raycast({ x: 0, y: 1.0, z: 3.6 }, { x: 0, y: 0, z: -1 }, 3, 'shooter');
  check('eigene Kapsel wird beim Raycast ignoriert', selfHit === null || selfHit.ownerId !== 'shooter',
    JSON.stringify(selfHit));

  // fremde Kapsel wird getroffen
  physics.createCharacter({ x: 0, z: 3, feetY: 0, ownerId: 'victim' });
  const otherHit = physics.raycast({ x: 0, y: 1.0, z: 5 }, { x: 0, y: 0, z: -1 }, 4, 'shooter');
  check('fremde Kapsel wird getroffen', otherHit?.kind === 'player' && otherHit.ownerId === 'victim',
    JSON.stringify(otherHit));

  void character;
  physics.dispose();
}

// --- Explosions-Sichtlinie ---------------------------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  physics.addBuildingPiece('wall-los', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 90 });

  check('Splash hinter der Wand wird blockiert',
    explosionReaches(physics, { x: -4, y: 1, z: 0 }, { x: 4, y: 1, z: 0 }, 'victim') === false);

  check('Splash ohne Deckung kommt durch',
    explosionReaches(physics, { x: -4, y: 1, z: 0 }, { x: -4, y: 1, z: 6 }, 'victim') === true);

  physics.dispose();
}

{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();

  check('Splash auf freier Flaeche kommt durch',
    explosionReaches(physics, { x: -4, y: 1, z: 0 }, { x: 4, y: 1, z: 0 }, 'victim') === true);

  // Kiste 4 x 2 x 2 in der Mitte: flach blockt sie, in der Hoehe nicht
  physics.addCrate({ x: 0, y: 1, z: 0, w: 4, h: 2, d: 2, color: 0 });

  check('Kiste blockt den Splash',
    explosionReaches(physics, { x: -4, y: 0.6, z: 0 }, { x: 4, y: 0.6, z: 0 }, 'victim') === false);

  check('ueber der Kiste ist der Weg frei',
    explosionReaches(physics, { x: -4, y: 3, z: 0 }, { x: 4, y: 3, z: 0 }, 'victim') === true);

  physics.dispose();
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Physik-Pruefungen bestanden.');
}
