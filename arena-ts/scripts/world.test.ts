#!/usr/bin/env node
/**
 * Prueft den seed-basierten Map-Generator (`shared/map/MapGenerator.ts`).
 *
 * Geprueft wird, was im Spiel sonst erst auffaellt:
 * - Determinismus: gleicher Seed = gleiche Karte, anderer Seed = andere Karte
 * - die Karte ist 120 x 120 m, alles liegt innerhalb der Arena
 * - Wachturm, Bruecken, Tunnel, Bunker und Wachposten sind vorhanden
 * - Startpunkte (Spieler, Bots) stehen frei und auf dem Boden
 * - Truhen stehen auf festem Grund an einem markanten Bauwerk
 * - die Laufwege sind im NavGrid wirklich begehbar
 * - Rampen fuehren auf das Turmdeck, A* findet den Weg dorthin
 * - Server und Client bauen aus derselben Karte identische Collider
 *
 * Aufruf: pnpm test:world
 */

import { PLAYER, WORLD } from '../shared/config/GameConfig.ts';
import {
  buildMapChests,
  buildMapPhysics,
  generateArenaMap,
} from '../shared/map/MapGenerator.ts';
import { MAP_HEIGHTS, boxFootprint } from '../shared/map/MapTemplates.ts';
import {
  GRID_CELLS_HALF,
  GRID_SIZE,
  gridCenter,
  isGridInsideArena,
} from '../shared/building/BuildingConfig.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import { NavGrid } from '../server/src/ai/NavGrid.ts';
import { findPath } from '../server/src/ai/Pathfinder.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const DELTA = 1 / 60;
const SEED = 20261220;

/** Kompakte Signatur der Karte - fuer den Determinismus-Vergleich. */
function signature(map) {
  return JSON.stringify({
    boxes: map.boxes.map((box) => [box.id, box.x, box.y, box.z, box.hx, box.hy, box.hz, box.rotX, box.rotY]),
    props: map.props.map((prop) => [prop.id, prop.kind, prop.x, prop.y, prop.z, prop.sx, prop.sy, prop.sz, prop.rotY]),
    ramps: map.ramps.map((ramp) => [ramp.low, ramp.high, ramp.width]),
    decks: map.decks.map((deck) => [deck.height, deck.rects.length]),
    spawns: map.spawnPoints,
    bots: map.botSpawns,
    chests: map.chests,
    loot: map.lootSpawns,
  });
}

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

await PhysicsWorld.initialize();
check('Rapier ist initialisiert', PhysicsWorld.isInitialized === true);

// --- Determinismus -------------------------------------------------------
console.log('');
console.log('-- Determinismus --');

const map = generateArenaMap(SEED);
const twin = generateArenaMap(SEED);
const other = generateArenaMap(SEED + 1);

check('gleicher Seed liefert dieselbe Karte', signature(map) === signature(twin));
check('anderer Seed liefert eine andere Karte', signature(map) !== signature(other));
check('Seed steht in der Karte', map.seed === SEED && other.seed === SEED + 1, `${map.seed}`);
check(
  'PRNG ist reproduzierbar (Mulberry32)',
  generateArenaMap(7).props.length === generateArenaMap(7).props.length
);

// --- Groesse und Inhalt --------------------------------------------------
console.log('');
console.log('-- Aufbau der Karte --');

check('Karte ist 120 x 120 m', map.halfSize * 2 === 120, `${map.halfSize * 2} m`);
// Die Werkzeugkarte bleibt bei 120 m; die gespielte offene Welt ist 480 m.
check(
  'Weltkonstante passt zur offenen Welt',
  WORLD.size === 480 && WORLD.halfSize === 240 && map.halfSize * 2 === 120,
  `${WORLD.size} m Welt, ${map.halfSize * 2} m Werkzeugkarte`
);
check('Bauwerke vorhanden', map.boxes.length >= 60, `${map.boxes.length} Boxen`);
check('Deckung vorhanden', map.props.length >= 20, `${map.props.length} Props`);
check('Decks fuer die Navigation', map.decks.length >= 4, `${map.decks.length} Ebenen`);
check('Rampen vorhanden', map.ramps.length >= 8, `${map.ramps.length} Rampen`);

const outside = map.boxes.filter((box) => {
  const footprint = boxFootprint(box);
  return (
    Math.abs(footprint.minX) > map.halfSize + 0.001 ||
    Math.abs(footprint.maxX) > map.halfSize + 0.001 ||
    Math.abs(footprint.minZ) > map.halfSize + 0.001 ||
    Math.abs(footprint.maxZ) > map.halfSize + 0.001
  );
});
check('alle Bauwerke liegen in der Arena', outside.length === 0, outside.slice(0, 4).map((b) => b.id).join(', '));

const propsOutside = map.props.filter(
  (prop) =>
    Math.abs(prop.x) + prop.sx / 2 > map.halfSize + 0.001 ||
    Math.abs(prop.z) + prop.sz / 2 > map.halfSize + 0.001 ||
    prop.sy / 2 > map.halfSize
);
check('alle Props liegen in der Arena', propsOutside.length === 0, propsOutside.slice(0, 4).map((p) => p.id).join(', '));

const ids = new Set();
let duplicate = null;
for (const entry of [...map.boxes, ...map.props]) {
  if (ids.has(entry.id)) duplicate = entry.id;
  ids.add(entry.id);
}
check('IDs sind eindeutig', duplicate === null, duplicate ?? '');

const kinds = (kind) => map.landmarks.filter((landmark) => landmark.kind === kind).length;
check('genau ein zentraler Wachturm', kinds('tower') === 1, `${kinds('tower')}`);
check('erhoehte Bruecken vorhanden', kinds('bridge') >= 3, `${kinds('bridge')}`);
check('Tunnel-Durchgaenge vorhanden', kinds('tunnel') >= 2, `${kinds('tunnel')}`);
check('Bunker-Haeuser vorhanden', kinds('bunker') >= 2, `${kinds('bunker')}`);
check('Wachposten vorhanden', kinds('watchpost') >= 2, `${kinds('watchpost')}`);

const crateCount = map.props.filter((prop) => prop.kind === 'crate').length;
check('Kisten stehen auch in der Kistenliste', map.crates.length === crateCount, `${map.crates.length}/${crateCount}`);

// --- Startpunkte ---------------------------------------------------------
console.log('');
console.log('-- Startpunkte --');

const physics = new PhysicsWorld();
buildMapPhysics(physics, map);
buildMapChests(physics, map);

check('zwoelf Spieler-Startpunkte', map.spawnPoints.length === 12, `${map.spawnPoints.length}`);
check('sechs Bot-Startpunkte', map.botSpawns.length === 6, `${map.botSpawns.length}`);

const allSpawns = [
  ...map.spawnPoints.map((point) => ({ ...point, kind: 'player' })),
  ...map.botSpawns.map((point) => ({ ...point, kind: 'bot' })),
];

const spawnInStructure = allSpawns.filter((spawn) =>
  map.boxes.some((box) => {
    if (box.role === 'decor') return false;
    const footprint = boxFootprint(box);
    return (
      spawn.x > footprint.minX - 0.6 &&
      spawn.x < footprint.maxX + 0.6 &&
      spawn.z > footprint.minZ - 0.6 &&
      spawn.z < footprint.maxZ + 0.6 &&
      box.y + box.hy > 0.4
    );
  })
);
check('kein Startpunkt in einem Bauwerk', spawnInStructure.length === 0, spawnInStructure.map((s) => `${s.x}/${s.z}`).join(', '));

const floatingSpawns = allSpawns.filter((spawn) => {
  const hit = physics.raycast({ x: spawn.x, y: 25, z: spawn.z }, { x: 0, y: -1, z: 0 }, 35);
  return !hit || Math.abs(hit.y) > 0.1;
});
check('jeder Startpunkt steht auf dem Boden', floatingSpawns.length === 0, floatingSpawns.map((s) => `${s.x}/${s.z}`).join(', '));

const spawnDistances = allSpawns.map((spawn) => Math.hypot(spawn.x, spawn.z));
check(
  'Startpunkte liegen im aeusseren Ring',
  spawnDistances.every((distance) => distance > 50 && distance < 58),
  `${Math.min(...spawnDistances).toFixed(1)} - ${Math.max(...spawnDistances).toFixed(1)} m`
);

const overlappingSpawns = [];
for (let a = 0; a < allSpawns.length; a += 1) {
  for (let b = a + 1; b < allSpawns.length; b += 1) {
    const distance = Math.hypot(allSpawns[a].x - allSpawns[b].x, allSpawns[a].z - allSpawns[b].z);
    if (distance < 3) overlappingSpawns.push(`${allSpawns[a].x}/${allSpawns[a].z}`);
  }
}
check('Startpunkte liegen auseinander', overlappingSpawns.length === 0, overlappingSpawns.join(', '));

// --- Truhen und Waffen-Spawns -------------------------------------------
console.log('');
console.log('-- Truhen und Loot --');

check('Truhen vorhanden', map.chests.length >= 5, `${map.chests.length}`);

const golden = map.chests.filter((chest) => chest.tier === 'golden');
check('genau eine goldene Truhe', golden.length === 1, `${golden.length}`);
check(
  'goldene Truhe steht auf der Turmspitze',
  golden.length === 1 && Math.abs(golden[0].y - MAP_HEIGHTS.towerSummit) < 0.001,
  golden.length ? `${golden[0].y}` : 'fehlt'
);

const floatingChests = map.chests.filter((chest) => {
  // Knapp ueber der Truhe messen: das Dach eines Bunkers liegt darueber
  const hit = physics.raycast(
    { x: chest.x, y: chest.y + 2.2, z: chest.z },
    { x: 0, y: -1, z: 0 },
    3
  );
  // Der Strahl trifft den Truhenkoerper: Oberkante = Standflaeche + 0,9 m
  return !hit || Math.abs(hit.y - (chest.y + 0.9)) > 0.08;
});
check('jede Truhe steht auf festem Grund', floatingChests.length === 0, floatingChests.map((c) => c.id).join(', '));

const orphanChests = map.chests.filter(
  (chest) => !map.landmarks.some((landmark) => Math.hypot(landmark.x - chest.x, landmark.z - chest.z) <= landmark.radius)
);
check('jede Truhe steht an einem Bauwerk', orphanChests.length === 0, orphanChests.map((c) => c.id).join(', '));

check('feste Waffen-Spawns vorhanden', map.lootSpawns.length >= 3, `${map.lootSpawns.length}`);
check(
  'Waffen-Spawns liegen hoch',
  map.lootSpawns.every((spot) => spot.y >= 4),
  map.lootSpawns.map((spot) => `${spot.weaponId}@${spot.y}`).join(', ')
);

// --- Bau-Raster ---------------------------------------------------------
console.log('');
console.log('-- Bauen --');

const buildable: readonly (readonly [number, number])[] = [
  [0, 0],
  [10, 10],
  [14, 14],
  [-15, -15],
  [-15, 14],
  [14, -15],
];
check(
  'Bauen ist auf der ganzen 120-m-Karte erlaubt',
  buildable.every(([gx, gz]) => isGridInsideArena(gx, 0, gz)),
  buildable.map(([gx, gz]) => `${gx}/${gz}`).join(', ')
);
check(
  'ausserhalb der Karte bleibt ausserhalb',
  !isGridInsideArena(GRID_CELLS_HALF, 0, 0) &&
    !isGridInsideArena(0, 0, GRID_CELLS_HALF) &&
    !isGridInsideArena(-GRID_CELLS_HALF - 1, 0, 0) &&
    !isGridInsideArena(0, 0, -GRID_CELLS_HALF - 1),
  `Feld ${GRID_CELLS_HALF} bzw. -${GRID_CELLS_HALF + 1} liegt neben der Kante`
);
check('GRID_SIZE passt zur Weltkante', (WORLD.halfSize / GRID_SIZE) % 1 === 0, `${WORLD.halfSize / GRID_SIZE} Felder`);

{
  const far = { x: gridCenter(14), z: gridCenter(14) };
  const hit = physics.raycast({ x: far.x, y: 20, z: far.z }, { x: 0, y: -1, z: 0 }, 30);
  check(
    'auch am Kartenrand traegt der Boden',
    hit !== null && Math.abs(hit.y) < 0.05,
    hit ? `y=${hit.y.toFixed(2)} bei ${far.x}/${far.z}` : 'kein Boden'
  );
}

// --- Laufwege -----------------------------------------------------------
console.log('');
console.log('-- Laufwege --');

const nav = new NavGrid(map.halfSize); // Werkzeugkarte, nicht die offene Welt
nav.rebuild(map.crates, map.blockers, { decks: map.decks, ramps: map.ramps });

const toolCells = Math.ceil((map.halfSize * 2) / 2);
check(
  'Raster deckt die Karte ab',
  nav.cols === toolCells && nav.rows === toolCells,
  `${nav.cols} x ${nav.rows}`
);
check('mehrere Ebenen (Boden + Decks)', nav.layerCount >= 5, `${nav.layerCount}`);

const blockedLaneSamples = [];
let laneSamples = 0;

for (const lane of map.lanes) {
  const centerX = (lane.minX + lane.maxX) / 2;
  const centerZ = (lane.minZ + lane.maxZ) / 2;
  const horizontal = lane.maxX - lane.minX >= lane.maxZ - lane.minZ;

  for (let t = 1; t < (horizontal ? lane.maxX - lane.minX : lane.maxZ - lane.minZ); t += 2) {
    const x = horizontal ? lane.minX + t : centerX;
    const z = horizontal ? centerZ : lane.minZ + t;
    laneSamples += 1;

    if (nav.isBlockedAt(nav.worldToCell(x), nav.worldToCell(z), 0)) {
      blockedLaneSamples.push(`${lane.id}@${x.toFixed(0)}/${z.toFixed(0)}`);
    }
  }
}
check(
  'Laufwege sind frei von Hindernissen',
  blockedLaneSamples.length === 0,
  blockedLaneSamples.slice(0, 6).join(', ')
);
check('Laufwege decken die Karte ab', laneSamples > 200, `${laneSamples} Proben`);

const blockedLaneCenterline = map.lanes.filter(
  (lane) => {
    const centerX = (lane.minX + lane.maxX) / 2;
    const centerZ = (lane.minZ + lane.maxZ) / 2;
    return nav.isBlockedAt(nav.worldToCell(centerX), nav.worldToCell(centerZ), 0);
  }
);
check('kein Laufweg komplett gesperrt', blockedLaneCenterline.length === 0, blockedLaneCenterline.map((lane) => lane.id).join(', '));

// --- Rampe und Wegfindung ----------------------------------------------
console.log('');
console.log('-- Begehbarkeit --');

const towerRamp = map.ramps.find(
  (ramp) => Math.abs(ramp.low.y) < 0.01 && Math.abs(ramp.high.y - MAP_HEIGHTS.towerDeck) < 0.01
);
check('Rampe vom Boden aufs Turmdeck vorhanden', towerRamp !== undefined);

if (towerRamp) {
  const walkPhysics = new PhysicsWorld();
  buildMapPhysics(walkPhysics, map);

  const dx = towerRamp.high.x - towerRamp.low.x;
  const dz = towerRamp.high.z - towerRamp.low.z;
  const length = Math.hypot(dx, dz);
  const direction = { x: dx / length, z: dz / length };

  // Etwas vor dem Fuss starten, damit die Figur sicher auf der Rampe landet
  const startX = towerRamp.low.x - direction.x * 1.6;
  const startZ = towerRamp.low.z - direction.z * 1.6;

  const handle = walkPhysics.createCharacter({ x: startX, z: startZ, feetY: 0.1, ownerId: 'ramp' });
  const velocity = { y: 0, grounded: false };
  let result = null;

  for (let step = 0; step < 500; step += 1) {
    result = stepCharacter(walkPhysics, handle, velocity, direction);
    if (result.y >= MAP_HEIGHTS.towerDeck - 0.15) break;
  }

  check(
    'Rampe fuehrt auf das Turmdeck',
    result !== null && result.y >= MAP_HEIGHTS.towerDeck - 0.2,
    result ? `y=${result.y.toFixed(2)} bei ${result.x.toFixed(1)}/${result.z.toFixed(1)}` : 'keine Bewegung'
  );
}

const pathToDeck = findPath(nav, { x: 0, y: 0, z: 26 }, { x: 0, y: MAP_HEIGHTS.towerDeck, z: 0 });
check('A* findet einen Weg aufs Turmdeck', pathToDeck !== null && pathToDeck.length > 2, pathToDeck ? `${pathToDeck.length} Wegpunkte` : 'kein Pfad');

if (pathToDeck && pathToDeck.length > 0) {
  const highest = Math.max(...pathToDeck.map((point) => point.y));
  check(
    'der Pfad wechselt auf die Deckebene',
    Math.abs(highest - MAP_HEIGHTS.towerDeck) < 0.2,
    `${highest.toFixed(2)}`
  );
}

// --- Server = Client ----------------------------------------------------
console.log('');
console.log('-- Server und Client --');

const serverWorld = new PhysicsWorld();
const expected = buildMapPhysics(serverWorld, map);
const chestBodies = buildMapChests(serverWorld, map);
check('buildMapPhysics zaehlt die Koerper', expected === serverWorld.colliderCount - chestBodies, `${expected}`);

const clientWorld = new PhysicsWorld();
buildMapPhysics(clientWorld, map);
buildMapChests(clientWorld, map);
check('Client baut gleich viele Collider', clientWorld.colliderCount === serverWorld.colliderCount, `${clientWorld.colliderCount}`);

let rayMismatch = 0;
let rayHits = 0;
for (let x = -54; x <= 54; x += 9) {
  for (let z = -54; z <= 54; z += 9) {
    const a = serverWorld.raycast({ x, y: 30, z }, { x: 0, y: -1, z: 0 }, 60);
    const b = clientWorld.raycast({ x, y: 30, z }, { x: 0, y: -1, z: 0 }, 60);

    if (!a || !b) {
      if (a !== b) rayMismatch += 1;
      continue;
    }

    rayHits += 1;
    if (Math.abs(a.distance - b.distance) > 1e-6 || Math.abs(a.y - b.y) > 1e-6) {
      rayMismatch += 1;
    }
  }
}
check('Server und Client treffen identisch', rayMismatch === 0, `${rayMismatch} Abweichungen bei ${rayHits} Treffern`);
check('die Strahlen treffen die Karte', rayHits > 40, `${rayHits} Treffer`);

// --- Ergebnis -----------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.log(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Pruefungen der generierten Karte bestanden.');
