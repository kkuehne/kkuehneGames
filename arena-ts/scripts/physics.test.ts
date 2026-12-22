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
import {
  distanceToBounds,
  explosionReaches,
  traceShot,
} from '../server/src/projectiles/ProjectilePhysics.ts';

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
  // Wand in der Zelle voraus, auf der zugewandten Kante (z = -2,00 m).
  physics.addBuildingPiece('wall-1', { type: 'wall', gridX: 0, gridY: 0, gridZ: -1, rotationY: 180 });

  const character = physics.createCharacter({ x: 0, z: 0, feetY: 0, ownerId: 'tester' });
  const velocity = { y: 0, grounded: false };

  let reachedZ = 0;
  for (let tick = 0; tick < 120; tick += 1) {
    const result = stepCharacter(physics, character, velocity, { x: 0, z: -1 });
    reachedZ = Math.min(reachedZ, result.z);
  }

  check('Wand stoppt die Figur', reachedZ > -1.9, `z = ${reachedZ.toFixed(2)} (Wand bei -2)`);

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

// --- Durchschlag von Schrot ---------------------------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  // Rotation 90: Wand steht quer zur Schussrichtung (dick in X, lang in Z) und
  // liegt auf der Zellkante x = -2,00 m.
  physics.addBuildingPiece('wall-pierce', { type: 'wall', gridX: 0, gridY: 0, gridZ: 0, rotationY: 90 });

  // Ziel hinter der Wand
  physics.createCharacter({ x: 4, z: 0, feetY: 0, ownerId: 'victim' });

  const flatFalloff = { start: 0, end: 0, min: 1 };

  const blocked = traceShot(
    physics,
    { x: -4, y: 1, z: 0 },
    { x: 1, y: 0, z: 0 },
    10,
    'shooter',
    0,
    12,
    flatFalloff,
    0
  );

  check('ohne Durchschlag stoppt die Wand', blocked.hits.length === 1 && blocked.stopped === true,
    `${blocked.hits.length} Treffer / stopped=${blocked.stopped}`);
  check('Wand nimmt vollen Schaden', Math.abs(blocked.hits[0].damage - 12) < 1e-6,
    String(blocked.hits[0].damage));

  const pierced = traceShot(
    physics,
    { x: -4, y: 1, z: 0 },
    { x: 1, y: 0, z: 0 },
    10,
    'shooter',
    0,
    12,
    flatFalloff,
    1
  );

  check('mit Durchschlag zwei Treffer', pierced.hits.length === 2, String(pierced.hits.length));
  check('zweiter Treffer ist der Spieler hinter der Wand',
    pierced.hits[1]?.kind === 'player' && pierced.hits[1]?.ownerId === 'victim',
    `${pierced.hits[1]?.kind}/${pierced.hits[1]?.ownerId}`);
  check('Durchschlag kostet 40 Prozent Energie',
    Math.abs((pierced.hits[1]?.damage ?? 0) - 7.2) < 1e-6,
    String(pierced.hits[1]?.damage));
  check('Spieler stoppt den Strahl', pierced.stopped === true);
  check('Flugstrecke zaehlt ueber die Wand hinaus', pierced.travelled > blocked.travelled,
    `${blocked.travelled.toFixed(1)} -> ${pierced.travelled.toFixed(1)}`);

  physics.dispose();
}

{
  // Kisten sind dicht: auch mit Durchschlag ist hinter der Kiste Schluss
  const physics = new PhysicsWorld();
  physics.addArenaFloor();
  physics.addCrate({ x: 0, y: 1, z: 0, w: 4, h: 2, d: 2, color: 0 });
  physics.createCharacter({ x: 4, z: 0, feetY: 0, ownerId: 'victim' });

  const trace = traceShot(
    physics,
    { x: -4, y: 1, z: 0 },
    { x: 1, y: 0, z: 0 },
    10,
    'shooter',
    0,
    12,
    { start: 0, end: 0, min: 1 },
    1
  );

  check('Kiste stoppt auch mit Durchschlag', trace.hits.length === 1 && trace.stopped === true,
    `${trace.hits.length} / ${trace.hits[0]?.kind}`);

  physics.dispose();
}

// --- Explosionsradius: naechster Punkt zaehlt ---------------------------
{
  // 4 m breite Wand, 0,3 m dick, 4 m hoch, Mittelpunkt im Ursprung
  const wall = { minX: -2, maxX: 2, minY: 0, maxY: 4, minZ: -0.15, maxZ: 0.15 };

  check('Punkt in der Wand: Abstand 0', distanceToBounds(wall, { x: 0, y: 2, z: 0 }) === 0);
  check('Kante statt Mittelpunkt zaehlt',
    Math.abs(distanceToBounds(wall, { x: 6, y: 2, z: 0 }) - 4) < 1e-9,
    String(distanceToBounds(wall, { x: 6, y: 2, z: 0 })));
  check('Bauteil mit Kante im 4,5-m-Radius wird erfasst',
    distanceToBounds(wall, { x: 6, y: 2, z: 0 }) <= 4.5);
  check('Bauteil ausserhalb bleibt stehen',
    distanceToBounds(wall, { x: 8, y: 2, z: 0 }) > 4.5,
    String(distanceToBounds(wall, { x: 8, y: 2, z: 0 })));
  check('Hoehe zaehlt mit',
    Math.abs(distanceToBounds(wall, { x: 0, y: 7, z: 0 }) - 3) < 1e-9,
    String(distanceToBounds(wall, { x: 0, y: 7, z: 0 })));
}

// --- Zerstoerter Boden: Figur faellt sofort -----------------------------
{
  const physics = new PhysicsWorld();
  physics.addArenaFloor();

  const floorCollider = physics.addBuildingPiece('floor-1', {
    type: 'floor',
    gridX: 0,
    gridY: 1,
    gridZ: 0,
    rotationY: 0,
  });

  const character = physics.createCharacter({ x: 0, z: 0, feetY: 4.35, ownerId: 'victim' });
  const velocity = { y: 0, grounded: false };

  for (let tick = 0; tick < 30; tick += 1) stepCharacter(physics, character, velocity, { x: 0, z: 0 });

  const standing = physics.getCharacterPosition(character);
  check('Figur steht auf dem gebauten Boden', Math.abs(standing.feetY - 4.3) < 0.12,
    standing.feetY.toFixed(2));

  // So entfernt der Raum den Collider bei einer Explosion
  physics.removeCollider(floorCollider);
  physics.step(DELTA);
  velocity.grounded = false;

  for (let tick = 0; tick < 90; tick += 1) stepCharacter(physics, character, velocity, { x: 0, z: 0 });

  const fallen = physics.getCharacterPosition(character);
  check('ohne Boden faellt die Figur herunter', fallen.feetY < 0.5, fallen.feetY.toFixed(2));
  check('sie landet auf dem Arena-Boden', Math.abs(fallen.feetY) < 0.15, fallen.feetY.toFixed(2));

  // eigene Kapsel ausblenden, sonst trifft der Strahl die stehende Figur
  const ray = physics.raycast({ x: 0, y: 6, z: 0 }, { x: 0, y: -1, z: 0 }, 10, 'victim');
  check('der Weg nach unten ist frei bis zum Arena-Boden', ray?.kind === 'arena', ray?.kind);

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
