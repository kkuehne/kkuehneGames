#!/usr/bin/env node
/**
 * Prueft die Arena-Map aus `shared/map/ArenaLayout.ts`.
 *
 * Geprueft wird, was im Spiel sonst erst auffaellt:
 * - Symmetrie der Bauwerke (180-Grad-Drehung und Spiegelung in X)
 * - Startpunkte stehen frei, Truhen stehen auf festem Grund
 * - Rampen sind begehbar, der Tunnel ist durchquerbar, Bruecken tragen
 * - Server und Client bauen aus derselben Funktion identische Collider
 *   (Vergleich ueber Raycasts, nicht ueber Vertrauen)
 *
 * Aufruf: pnpm test:map
 */

import { ARENA, PLAYER } from '../shared/config/GameConfig.ts';
import {
  ARENA_CHESTS,
  ARENA_CRATES,
  ARENA_LOOT_SPAWNS,
  ARENA_SPAWN_POINTS,
  ARENA_STRUCTURES,
  ARENA_HEIGHTS,
  buildChestPhysics,
  buildArenaPhysics,
  pointInsideBox,
} from '../shared/map/ArenaLayout.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const DELTA = 1 / 60;

/** Figur einen Schritt bewegen; Schwerkraft wie im Client (nur in der Luft). */
function stepCharacter(physics, handle, velocity, input) {
  let vy = velocity.y;

  if (velocity.grounded && vy <= 0) vy = 0;
  else vy += PLAYER.gravity * DELTA;

  const result = physics.moveCharacter(handle, {
    x: input.x * PLAYER.moveSpeed * DELTA,
    y: vy * DELTA,
    z: input.z * PLAYER.moveSpeed * DELTA,
  });

  physics.step(DELTA);
  velocity.y = result.grounded && vy <= 0 ? 0 : vy;
  velocity.grounded = result.grounded;
  return result;
}

/**
 * Laeuft in eine Richtung, bis die Zielflaeche erreicht ist (oder die Schritte
 * ausgehen). Ohne Abbruch wuerde die Figur oben weiterlaufen und auf der
 * Gegenseite wieder herunterspazieren.
 */
function walkUntil(physics, start, input, targetY, maxSteps = 400) {
  const handle = physics.createCharacter({
    x: start.x,
    z: start.z,
    feetY: start.feetY,
    ownerId: start.ownerId ?? 'walker',
  });
  const velocity = { y: 0, grounded: false };

  let result = null;
  for (let step = 0; step < maxSteps; step += 1) {
    result = stepCharacter(physics, handle, velocity, input);
    if (targetY !== null && result.y >= targetY) break;
  }

  return result;
}

/** Grundflaeche einer Box in der XZ-Ebene (Drehung beruecksichtigt). */
function footprint(item) {
  const angle = (item.rotY * Math.PI) / 180;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  return { x: item.hx * cos + item.hz * sin, z: item.hx * sin + item.hz * cos };
}

await PhysicsWorld.initialize();
check('Rapier ist initialisiert', PhysicsWorld.isInitialized === true);

// --- Aufbau -------------------------------------------------------------
console.log('');
console.log('-- Aufbau der Map --');

check('Bauwerke vorhanden', ARENA_STRUCTURES.length >= 40, `${ARENA_STRUCTURES.length} Boxen`);
check('acht Kisten', ARENA_CRATES.length === 8, `${ARENA_CRATES.length}`);
check('sechs Truhen', ARENA_CHESTS.length === 6, `${ARENA_CHESTS.length}`);
check('drei feste Waffen-Spawns', ARENA_LOOT_SPAWNS.length === 3, `${ARENA_LOOT_SPAWNS.length}`);
check('zehn Startpunkte', ARENA_SPAWN_POINTS.length === 10, `${ARENA_SPAWN_POINTS.length}`);

const ids = new Set();
for (const item of ARENA_STRUCTURES) {
  check(`ID eindeutig: ${item.id}`, !ids.has(item.id));
  ids.add(item.id);
}

const outside = ARENA_STRUCTURES.filter((item) => {
  const fp = footprint(item);
  return (
    Math.abs(item.x) + fp.x > ARENA.halfSize + 0.001 ||
    Math.abs(item.z) + fp.z > ARENA.halfSize + 0.001
  );
});
check('alle Bauwerke liegen in der Arena', outside.length === 0, outside.map((b) => b.id).join(', '));

// Turm, Bruecken und Tunnel muessen wirklich existieren
const deck = ARENA_STRUCTURES.find((item) => item.id === 'tower-deck');
check(
  'Turmdeck auf 4,4 m',
  deck !== undefined && Math.abs(deck.y + deck.hy - ARENA_HEIGHTS.deck) < 0.001,
  deck ? `${deck.y + deck.hy}` : 'fehlt'
);

const summit = ARENA_STRUCTURES.find((item) => item.id === 'tower-summit');
check(
  'Turmspitze auf 7,4 m',
  summit !== undefined && Math.abs(summit.y + summit.hy - ARENA_HEIGHTS.summit) < 0.001,
  summit ? `${summit.y + summit.hy}` : 'fehlt'
);

const ramps = ARENA_STRUCTURES.filter((item) => item.role === 'ramp');
check('acht begehbare Rampen', ramps.length === 8, `${ramps.length}`);
check(
  'Rampen sind nicht steiler als 40 Grad',
  ramps.every((item) => Math.abs(item.rotX) <= 40),
  ramps.map((item) => `${item.id}:${Math.abs(item.rotX).toFixed(1)}`).join(' ')
);

const bridges = ARENA_STRUCTURES.filter((item) => item.id.startsWith('bridge-') && item.role === 'solid');
const bridgeDecks = bridges.filter((item) => !item.id.includes('rail') && !item.id.includes('post'));
check('zwei Bruecken mit je zwei Segmenten', bridgeDecks.length === 4, `${bridgeDecks.length}`);
check(
  'Bruecken liegen auf Deckhoehe',
  bridgeDecks.every((item) => Math.abs(item.y + item.hy - ARENA_HEIGHTS.deck) < 0.001)
);

const tunnelPillars = ARENA_STRUCTURES.filter((item) => item.id.startsWith('tunnel-pillar'));
const tunnelWalls = ARENA_STRUCTURES.filter((item) => item.id.startsWith('tunnel-wall'));
check('sechs Tunnelpfeiler', tunnelPillars.length === 6, `${tunnelPillars.length}`);
check('zwei Tunnelwaende', tunnelWalls.length === 2, `${tunnelWalls.length}`);

// --- Symmetrie ----------------------------------------------------------
console.log('');
console.log('-- Symmetrie --');

function sameShape(a, b) {
  const fa = footprint(a);
  const fb = footprint(b);
  return (
    Math.abs(fa.x - fb.x) < 0.001 &&
    Math.abs(fa.z - fb.z) < 0.001 &&
    Math.abs(a.hy - b.hy) < 0.001 &&
    Math.abs(a.rotX - b.rotX) < 0.001
  );
}

function mismatch(transform) {
  const missing = [];
  for (const item of ARENA_STRUCTURES) {
    const target = transform(item);
    const found = ARENA_STRUCTURES.find((other) => {
      if (other.surface !== item.surface || other.role !== item.role) return false;
      if (Math.abs(other.x - target.x) > 0.001 || Math.abs(other.z - target.z) > 0.001) return false;
      if (Math.abs(other.y - item.y) > 0.001) return false;
      return sameShape(item, other);
    });
    if (!found) missing.push(item.id);
  }
  return missing;
}

const rotate180 = mismatch((item) => ({ x: -item.x, z: -item.z }));
check('180-Grad-Symmetrie', rotate180.length === 0, rotate180.slice(0, 6).join(', '));

const mirrorX = mismatch((item) => ({ x: -item.x, z: item.z }));
check('Spiegelung in X', mirrorX.length === 0, mirrorX.slice(0, 6).join(', '));

const mirrorZ = mismatch((item) => ({ x: item.x, z: -item.z }));
check('Spiegelung in Z', mirrorZ.length === 0, mirrorZ.slice(0, 6).join(', '));

// --- Physik -------------------------------------------------------------
console.log('');
console.log('-- Physik --');

const server = new PhysicsWorld();
const expected = buildArenaPhysics(server);
check('buildArenaPhysics zaehlt die Koerper', expected === 1 + ARENA_CRATES.length + ARENA_STRUCTURES.length, `${expected}`);
const chestBodies = buildChestPhysics(server);
check('sechs Truhenkoerper', chestBodies === ARENA_CHESTS.length, `${chestBodies}`);
check('Collider im Server', server.colliderCount === expected + chestBodies, `${server.colliderCount}`);

// Client baut dieselbe Welt aus derselben Funktion
const client = new PhysicsWorld();
buildArenaPhysics(client);
buildChestPhysics(client);
check('Collider im Client', client.colliderCount === server.colliderCount, `${client.colliderCount}`);

// Raycast-Vergleich: gleiche Strahlen, gleiche Treffer
let rayMismatch = 0;
let rayHits = 0;
for (let x = -24; x <= 24; x += 4) {
  for (let z = -24; z <= 24; z += 4) {
    const a = server.raycast({ x, y: 40, z }, { x: 0, y: -1, z: 0 }, 60);
    const b = client.raycast({ x, y: 40, z }, { x: 0, y: -1, z: 0 }, 60);

    if (!a || !b) {
      if (a !== b) rayMismatch += 1;
      continue;
    }

    rayHits += 1;
    if (
      Math.abs(a.distance - b.distance) > 1e-6 ||
      Math.abs(a.y - b.y) > 1e-6 ||
      a.kind !== b.kind
    ) {
      rayMismatch += 1;
    }
  }
}
check('Server und Client treffen identisch', rayMismatch === 0, `${rayMismatch} Abweichungen bei ${rayHits} Treffern`);
check('die Strahlen treffen die Arena', rayHits > 100, `${rayHits} Treffer`);

// Startpunkte: frei und auf dem Boden
console.log('');
console.log('-- Startpunkte --');

const blockedSpawns = ARENA_SPAWN_POINTS.filter((spawn) => {
  const point = { x: spawn.x, y: 0.95, z: spawn.z };
  return ARENA_STRUCTURES.some((item) => pointInsideBox(point, item));
});
check('kein Startpunkt in einem Bauwerk', blockedSpawns.length === 0, blockedSpawns.map((s) => `${s.x}/${s.z}`).join(', '));

const floatingSpawns = ARENA_SPAWN_POINTS.filter((spawn) => {
  const hit = server.raycast({ x: spawn.x, y: 30, z: spawn.z }, { x: 0, y: -1, z: 0 }, 60);
  return !hit || Math.abs(hit.y) > 0.05;
});
check('jeder Startpunkt steht auf dem Boden', floatingSpawns.length === 0, floatingSpawns.map((s) => `${s.x}/${s.z}`).join(', '));

// Truhen: stehen auf festem Grund
console.log('');
console.log('-- Truhen --');

for (const chest of ARENA_CHESTS) {
  // Neben der Truhe messen: der Strahl soll die Standflaeche treffen, nicht
  // den Truhenkoerper selbst.
  const hit = server.raycast(
    { x: chest.x + 1.6, y: chest.y + 1.5, z: chest.z + 1.6 },
    { x: 0, y: -1, z: 0 },
    6
  );
  const ground = hit ? hit.y : null;
  check(
    `Truhe ${chest.id} steht auf Grund (${chest.y})`,
    ground !== null && Math.abs(ground - chest.y) < 0.06,
    ground === null ? 'kein Boden' : `${ground.toFixed(2)}`
  );
}

const golden = ARENA_CHESTS.filter((chest) => chest.tier === 'golden');
check('genau eine goldene Truhe', golden.length === 1, `${golden.length}`);
check(
  'goldene Truhe steht ganz oben',
  golden.length === 1 && Math.abs(golden[0].y - ARENA_HEIGHTS.summit) < 0.001,
  golden.length ? `${golden[0].y}` : 'fehlt'
);

const tunnelChest = ARENA_CHESTS.find((chest) => chest.id === 'chest-tunnel');
check(
  'Truhe im Tunnel liegt unter dem Deck',
  tunnelChest !== undefined && tunnelChest.y < ARENA_HEIGHTS.deck,
  tunnelChest ? `${tunnelChest.y}` : 'fehlt'
);

// Feste Spawns: liegen auf Bauwerken
for (const spot of ARENA_LOOT_SPAWNS) {
  const hit = server.raycast({ x: spot.x, y: spot.y + 1.5, z: spot.z }, { x: 0, y: -1, z: 0 }, 6);
  check(
    `Waffen-Spawn ${spot.weaponId} liegt auf ${spot.note}`,
    hit !== null && Math.abs(hit.y - spot.y) < 0.06,
    hit ? `${hit.y.toFixed(2)}` : 'kein Boden'
  );
}

// --- Begehbarkeit -------------------------------------------------------
console.log('');
console.log('-- Begehbarkeit --');

{
  // Turmrampe hochlaufen (Nordseite, Fuss bei z = 16)
  const physics = new PhysicsWorld();
  buildArenaPhysics(physics);
  const result = walkUntil(
    physics,
    { x: 0, z: 17.6, feetY: 0.1, ownerId: 'ramp' },
    { x: 0, z: -1 },
    ARENA_HEIGHTS.deck - 0.1
  );

  check(
    'Rampe fuehrt auf das Turmdeck',
    result !== null && result.y > ARENA_HEIGHTS.deck - 0.15 && result.z > 6.4 && result.z < 8.4,
    result ? `y=${result.y.toFixed(2)} z=${result.z.toFixed(2)}` : 'keine Bewegung'
  );
}

{
  // Durch den Tunnel von West nach Ost (unter dem Deck hindurch, neben der
  // Truhe und zwischen den Pfeilerreihen)
  const physics = new PhysicsWorld();
  buildArenaPhysics(physics);
  buildChestPhysics(physics);
  const handle = physics.createCharacter({ x: -13, z: 1.4, feetY: 0.1, ownerId: 'tunnel' });
  const velocity = { y: 0, grounded: false };
  let result = null;

  for (let step = 0; step < 260; step += 1) {
    result = stepCharacter(physics, handle, velocity, { x: 1, z: 0 });
  }

  check(
    'Tunnel ist durchquerbar',
    result !== null && result.x > 9 && Math.abs(result.y) < 0.2,
    result ? `x=${result.x.toFixed(2)} y=${result.y.toFixed(2)}` : 'keine Bewegung'
  );
}

{
  // Auf die Bruecke fallen und stehen bleiben
  const physics = new PhysicsWorld();
  buildArenaPhysics(physics);
  const handle = physics.createCharacter({ x: 11, z: 4.5, feetY: 6.5, ownerId: 'bridge' });
  const velocity = { y: 0, grounded: false };
  let result = null;

  for (let step = 0; step < 90; step += 1) {
    result = stepCharacter(physics, handle, velocity, { x: 0, z: 0 });
  }

  check(
    'Bruecke traegt (4,4 m)',
    result !== null && Math.abs(result.y - ARENA_HEIGHTS.deck) < 0.08 && result.grounded,
    result ? `y=${result.y.toFixed(2)}` : 'kein Boden'
  );
}

{
  // Seitenplattform ueber die Rampe erreichen (Ost, Nordseite)
  const physics = new PhysicsWorld();
  buildArenaPhysics(physics);
  const result = walkUntil(
    physics,
    { x: 21, z: 16.6, feetY: 0.1, ownerId: 'platform' },
    { x: 0, z: -1 },
    ARENA_HEIGHTS.deck - 0.1
  );

  check(
    'Rampe fuehrt auf die Seitenplattform',
    result !== null && result.y > ARENA_HEIGHTS.deck - 0.15 && result.z < 8.5,
    result ? `y=${result.y.toFixed(2)} z=${result.z.toFixed(2)}` : 'keine Bewegung'
  );
}

{
  // Vom Deck auf die Turmspitze (innere Rampe)
  const physics = new PhysicsWorld();
  buildArenaPhysics(physics);
  const result = walkUntil(
    physics,
    { x: 0, z: 6.9, feetY: ARENA_HEIGHTS.deck + 0.15, ownerId: 'summit' },
    { x: 0, z: -1 },
    ARENA_HEIGHTS.summit - 0.1
  );

  check(
    'Rampe fuehrt auf die Turmspitze',
    result !== null && result.y > ARENA_HEIGHTS.summit - 0.2 && Math.abs(result.z) <= 4,
    result ? `y=${result.y.toFixed(2)} z=${result.z.toFixed(2)}` : 'keine Bewegung'
  );
}

// --- Ergebnis -----------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.log(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Pruefungen der Arena-Map bestanden.');
