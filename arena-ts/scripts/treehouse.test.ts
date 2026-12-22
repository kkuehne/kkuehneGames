#!/usr/bin/env node
/**
 * Prueft das Baumhaus-Dorf mit Haengebruecken (`shared/world/TreehouseVillage.ts`).
 *
 * Geprueft wird, was sonst erst im Spiel auffaellt:
 *
 * - **Koordinaten**: gleicher Seed = gleiches Dorf, 3-4 Baumhaeuser mit 12-16 m
 *   Verandahoehe, trocken, abseits von Festungen und Arena.
 * - **Bruecken**: jede Bruecke verbindet zwei echte Baumhaeuser, die Planken
 *   fuellen die Spanne lueckenlos und haengen in der Mitte durch.
 * - **Planken**: jede ist ein eigenes Holz-Bauteil mit 120 HP, hat einen
 *   Rapier-Collider (`piece`) und begehbare NavGrid-Zellen. Ein Treffer mit
 *   120 Schaden reisst sie heraus - Collider weg, Zelle gesperrt.
 * - **Begehbarkeit**: die Rampe fuehrt vom Boden auf die Veranda, ein Bot
 *   findet einen Pfad ueber die Bruecke zum Nachbarhaus.
 *
 * Aufruf: pnpm test:treehouse
 */

import { OPEN_WORLD, PLAYER, WORLD } from '../shared/config/GameConfig.ts';
import { buildMapChests, buildMapPhysics } from '../shared/map/MapGenerator.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import { generateFoliage } from '../shared/terrain/FoliageGenerator.ts';
import { addTreehouseStructurePhysics } from '../shared/world/TreehousePhysics.ts';
import { TREEHOUSE, treehouseRespawnPoint } from '../shared/world/TreehouseVillage.ts';
import { generateOpenWorld } from '../shared/world/WorldGenerator.ts';
import { NavGrid } from '../server/src/ai/NavGrid.ts';
import { findPath } from '../server/src/ai/Pathfinder.ts';
import { BridgePlankSystem } from '../server/src/building/BridgePlankSystem.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: string): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const DELTA = 1 / 60;
const SEED = 20261220;

await PhysicsWorld.initialize();

// --- Determinismus -------------------------------------------------------
console.log('');
console.log('-- Determinismus --');

const world = generateOpenWorld(SEED);
const twin = generateOpenWorld(SEED);
const other = generateOpenWorld(SEED + 7);

const signature = (value: typeof world): string =>
  JSON.stringify({
    village: value.treehouses.x + '/' + value.treehouses.z,
    houses: value.treehouses.treehouses,
    bridges: value.treehouses.bridges.map((bridge) => [bridge.id, bridge.fromId, bridge.toId, bridge.length]),
    planks: value.treehouses.planks.map((plank) => [plank.id, plank.x, plank.y, plank.z]),
  });

check('gleicher Seed liefert dasselbe Dorf', signature(world) === signature(twin));
check(
  'anderer Seed setzt das Dorf woandershin',
  Math.hypot(world.treehouses.x - other.treehouses.x, world.treehouses.z - other.treehouses.z) > 20,
  `${world.treehouses.x}/${world.treehouses.z} gegen ${other.treehouses.x}/${other.treehouses.z}`
);

const village = world.treehouses;
const houses = village.treehouses;

// --- Koordinaten ---------------------------------------------------------
console.log('');
console.log('-- Baumhaus-Koordinaten --');

check(
  '3 bis 4 Baumhaeuser',
  houses.length >= TREEHOUSE.minCount && houses.length <= TREEHOUSE.maxCount,
  `${houses.length}`
);
check(
  'jedes Baumhaus steht 12-16 m ueber dem Dorfboden',
  houses.every(
    (site) =>
      site.height >= TREEHOUSE.minDeckHeight &&
      site.height <= TREEHOUSE.maxDeckHeight &&
      Math.abs(site.deckY - (village.y + site.height)) < 0.02
  ),
  houses.map((site) => `${site.height} m`).join(', ')
);
check(
  'jeder Stamm reicht vom eigenen Boden bis zur Veranda',
  houses.every((site) => site.deckY - site.groundY >= TREEHOUSE.minDeckHeight - 4),
  houses.map((site) => `${(site.deckY - site.groundY).toFixed(1)} m`).join(', ')
);
check(
  'kein Baumhaus steht im Wasser',
  houses.every((site) => site.groundY > 1.5 && world.terrain.getHeightAt(site.x, site.z) > 1.5),
  houses.map((site) => site.groundY.toFixed(1)).join(', ')
);
check(
  'das Dorf liegt abseits der Festungen',
  houses.every((site) =>
    world.sites.every((fort) => Math.hypot(site.x - fort.x, site.z - fort.z) > OPEN_WORLD.siteRadius + 20)
  )
);
check(
  'das Dorf liegt abseits der Plateau-Arena',
  houses.every((site) => Math.hypot(site.x, site.z) > 100)
);
check(
  'alle Baumhaeuser liegen in der Welt',
  houses.every(
    (site) => Math.abs(site.x) < WORLD.halfSize - 20 && Math.abs(site.z) < WORLD.halfSize - 20
  )
);
check(
  'die Baumhaeuser ueberlappen sich nicht',
  houses.every((site, index) =>
    houses.every(
      (otherHouse, otherIndex) =>
        index === otherIndex ||
        Math.hypot(site.x - otherHouse.x, site.z - otherHouse.z) > TREEHOUSE.deckRadius * 2
    )
  )
);

const landmark = world.map.landmarks.find((entry) => entry.kind === 'treehouse');
check('das Dorf ist eine Landmarke (Kompass/Minimap)', landmark !== undefined, landmark?.label);
check(
  'die Landmarke traegt den Namen Baumhaeuser',
  landmark?.label === 'Baumhaeuser',
  landmark?.label
);

check(
  'jede Kabine hat eine goldene Truhe',
  houses.every((site) =>
    world.map.chests.some(
      (chest) => chest.id === site.chestId && chest.tier === 'golden' && Math.abs(chest.y - site.deckY) < 0.01
    )
  ),
  houses.map((site) => site.chestId).join(', ')
);

// --- Bruecken ------------------------------------------------------------
console.log('');
console.log('-- Bruecken-Verbindungen --');

const housesById = new Map(houses.map((site) => [site.id, site]));

check(
  'jedes Baumhaus haengt an einer Bruecke',
  houses.every((site) =>
    village.bridges.some((bridge) => bridge.fromId === site.id || bridge.toId === site.id)
  ),
  `${village.bridges.length} Bruecken`
);
check(
  'jede Bruecke verbindet zwei verschiedene Baumhaeuser',
  village.bridges.every(
    (bridge) =>
      bridge.fromId !== bridge.toId &&
      housesById.has(bridge.fromId) &&
      housesById.has(bridge.toId)
  )
);
check(
  'die Brueckenenden liegen an den Veranden',
  village.bridges.every((bridge) => {
    const from = housesById.get(bridge.fromId)!;
    const to = housesById.get(bridge.toId)!;
    const fromGap = Math.abs(Math.hypot(bridge.from.x - from.x, bridge.from.z - from.z) - from.deckRadius * 0.95);
    const toGap = Math.abs(Math.hypot(bridge.to.x - to.x, bridge.to.z - to.z) - to.deckRadius * 0.95);
    return fromGap < 0.3 && toGap < 0.3;
  })
);
check(
  'die Bruecken sind lang genug fuer einen Abgrund',
  village.bridges.every((bridge) => bridge.length > 6),
  village.bridges.map((bridge) => `${bridge.length} m`).join(', ')
);
check(
  'die Bruecken steigen hoechstens 12 Grad',
  village.bridges.every((bridge) => {
    const rise = Math.abs(bridge.to.y - bridge.from.y);
    return (Math.atan2(rise, bridge.length) * 180) / Math.PI <= 12;
  }),
  village.bridges
    .map((bridge) => {
      const rise = Math.abs(bridge.to.y - bridge.from.y);
      const angle = (Math.atan2(rise, bridge.length) * 180) / Math.PI;
      return `${angle.toFixed(1)} Grad`;
    })
    .join(', ')
);

const spacingOk = village.bridges.every((bridge) => {
  const planks = bridge.planks;
  if (planks.length < 6) return false;

  const gap = bridge.length / planks.length;
  return planks.every((plank, index) => {
    if (index === 0) return true;
    const previous = planks[index - 1]!;
    const step = Math.hypot(plank.x - previous.x, plank.z - previous.z);
    return Math.abs(step - gap) < 0.05;
  });
});
check('die Planken fuellen die Spanne lueckenlos', spacingOk);
check(
  'die Bruecken haengen in der Mitte durch',
  village.bridges.every((bridge) => {
    const middle = bridge.planks[Math.floor(bridge.planks.length / 2)]!;
    const chord = (bridge.from.y + bridge.to.y) / 2;
    return middle.y < chord - 0.3;
  })
);
check(
  'jede Planke gehoert zu ihrer Bruecke',
  village.bridges.every((bridge) =>
    bridge.planks.every((plank) => plank.bridgeId === bridge.id && plank.halfWidth * 2 === TREEHOUSE.bridgeWidth)
  )
);
check(
  'achtzig Planken haben eindeutige IDs',
  new Set(village.planks.map((plank) => plank.id)).size === village.planks.length,
  `${village.planks.length} Planken`
);

// --- Rampe ---------------------------------------------------------------
console.log('');
console.log('-- Aufstieg --');

const withRamp = houses.filter((site) => site.ramp);
check('mindestens ein Baumhaus hat eine Aufstiegs-Rampe', withRamp.length >= 1, `${withRamp.length}`);

const rampSite = withRamp[0]!;
const ramp = rampSite.ramp!;
const rampRun = Math.hypot(ramp.to.x - ramp.from.x, ramp.to.z - ramp.from.z);
const rampAngle = (Math.atan2(ramp.to.y - ramp.from.y, rampRun) * 180) / Math.PI;
check('die Rampe endet auf der Veranda', Math.abs(ramp.to.y - rampSite.deckY) < 0.01, `${ramp.to.y}`);
check('die Rampe ist steigbar (unter 50 Grad)', rampAngle > 15 && rampAngle < 50, `${rampAngle.toFixed(1)} Grad`);
check(
  'die Rampe steht als begehbares Kartenbauteil',
  world.map.ramps.some((entry) => entry.id === `${rampSite.id}-ramp` && entry.nav === true)
);

// --- Physik --------------------------------------------------------------
console.log('');
console.log('-- Physik --');

const physics = new PhysicsWorld();
buildMapPhysics(physics, world.map, world.terrain);
buildMapChests(physics, world.map);
const structureColliders = addTreehouseStructurePhysics(physics, village);
check('Stamm, Veranda und Kabine tragen Collider', structureColliders >= houses.length * 6, `${structureColliders} Collider`);

const verandaPoint = (() => {
  const site = houses[1] ?? houses[0]!;
  const radius = site.deckRadius - TREEHOUSE.verandaWidth / 2;
  return { site, x: site.x + radius, z: site.z };
})();
const deckHit = physics.raycast(
  { x: verandaPoint.x + 0.13, y: verandaPoint.site.deckY + 6, z: verandaPoint.z + 0.19 },
  { x: 0, y: -1, z: 0 },
  12
);
check(
  'die Veranda ist begehbar (fester Boden)',
  deckHit !== null && Math.abs(deckHit.y - verandaPoint.site.deckY) < 0.25,
  deckHit ? `y ${deckHit.y.toFixed(2)} erwartet ${verandaPoint.site.deckY.toFixed(2)}` : 'kein Treffer'
);

const middleBridge = village.bridges[0]!;
const middlePlank = middleBridge.planks[Math.floor(middleBridge.planks.length / 2)]!;

// --- NavGrid und Zersoerung ---------------------------------------------
console.log('');
console.log('-- Begehbare, zerschiessbare Planken --');

const nav = new NavGrid(WORLD.halfSize);
const rampBlockers = world.map.ramps
  .filter((entry) => !entry.nav)
  .map((entry) => ({
    minX: Math.min(entry.low.x, entry.high.x) - entry.width / 2,
    maxX: Math.max(entry.low.x, entry.high.x) + entry.width / 2,
    minZ: Math.min(entry.low.z, entry.high.z) - entry.width / 2,
    maxZ: Math.max(entry.low.z, entry.high.z) + entry.width / 2,
  }));

nav.rebuild(world.map.crates, [...world.map.blockers, ...rampBlockers], {
  decks: world.map.decks.filter((deck) => deck.nav),
  ramps: world.map.ramps.filter((entry) => entry.nav),
  terrain: world.terrain,
  foliage: generateFoliage(world.map, world.terrain),
  lanes: [],
});

const planks = new BridgePlankSystem();
planks.reset(village, physics, nav);

const plankHit = physics.raycast(
  { x: middlePlank.x + 0.11, y: middlePlank.y + 3, z: middlePlank.z + 0.07 },
  { x: 0, y: -1, z: 0 },
  6
);
check(
  'jede Planke hat einen eigenen Collider (piece)',
  plankHit !== null && plankHit.kind === 'piece' && plankHit.ownerId === middlePlank.id,
  plankHit ? `${plankHit.kind}/${plankHit.ownerId}` : 'kein Treffer'
);

check(
  'alle Planken sind im System',
  planks.count === village.planks.length && planks.maxHp === 120,
  `${planks.count} Planken, ${planks.maxHp} HP`
);
check(
  'frisch sind alle Planken unbeschaedigt',
  village.planks.every((plank) => planks.hpOf(plank.id) === TREEHOUSE.plankHp)
);

const plankCell = (plank: { x: number; z: number; y: number }): { cx: number; cz: number; layer: number } => ({
  cx: nav.worldToCell(plank.x),
  cz: nav.worldToCell(plank.z),
  layer: nav.layerForY(plank.y),
});
const walkable = (plank: { x: number; z: number; y: number }): boolean => {
  const cell = plankCell(plank);
  return !nav.isBlockedAt(cell.cx, cell.cz, cell.layer);
};
check('die Planken sind fuer Bots begehbar', village.planks.every(walkable));
check(
  'die Bruecke ist eine eigene Nav-Ebene ueber dem Boden',
  village.planks.every((plank) => {
    const cell = plankCell(plank);
    // `layerForY` darf bis 0,6 m ueber der Planke liegen (Durchhang) - die
    // Planke gehoert dann zur Veranda-Ebene darueber.
    return nav.layerHeight(cell.layer) > 1 && nav.layerHeight(cell.layer) <= plank.y + 0.61;
  })
);

// Ein Pfad von der einen Veranda zur anderen fuehrt ueber die Bruecke.
const navStart = houses[0]!;
const navGoal = houses[1] ?? houses[houses.length - 1]!;
const path = findPath(
  nav,
  { x: navStart.x, y: navStart.deckY, z: navStart.z },
  { x: navGoal.x, y: navGoal.deckY, z: navGoal.z }
);
check('ein Bot findet einen Pfad zum Nachbarhaus', path !== null && path.length > 1, path ? `${path.length} Punkte` : 'kein Pfad');
check(
  'der Pfad bleibt in der Luft (Veranda/Bruecke, nicht am Boden)',
  path !== null && path.every((point) => point.y > Math.min(navStart.deckY, navGoal.deckY) - TREEHOUSE.sag - 1),
  path ? `tiefster Punkt ${Math.min(...path.map((point) => point.y)).toFixed(1)} m` : 'kein Pfad'
);

// 120 HP: erst anknacksen, dann reissen
const targetId = middlePlank.id;
const hitOne = planks.damageById(targetId, 60, 'tester');
check('60 Schaden reissen eine Planke nicht heraus', hitOne.damaged && !hitOne.destroyed && planks.hpOf(targetId) === 60);

const collidersBefore = physics.colliderCount;
const hitTwo = planks.damageById(targetId, 60, 'tester');
check('die zweite Haelfte zerstoert die Planke (120 HP)', hitTwo.destroyed && !planks.plank(targetId));
check('der Collider der Planke ist weg', physics.colliderCount === collidersBefore - 1);
check(
  'die zerstoerte Planke ist aus dem NavGrid ausgetragen',
  !nav.pieceWalk.has(targetId)
);

const afterHit = physics.raycast(
  { x: middlePlank.x + 0.11, y: middlePlank.y + 3, z: middlePlank.z + 0.07 },
  { x: 0, y: -1, z: 0 },
  6
);
check(
  'durch die Luecke faellt man ins Leere',
  afterHit === null || afterHit.kind !== 'piece' || afterHit.ownerId !== targetId,
  afterHit ? `${afterHit.kind}@${afterHit.y.toFixed(1)} m` : 'freier Fall'
);

// Ganze Bruecke weg: dann ist die Luecke wirklich gesperrt (keine Nachbarplanke
// deckt die Zelle mehr ab).
for (const plank of middleBridge.planks) planks.damageById(plank.id, TREEHOUSE.plankHp, 'tester');
check(
  'ohne Planken ist die Bruecke fuer Bots gesperrt',
  !walkable(middlePlank),
  `Ebene ${plankCell(middlePlank).layer}`
);

// Druckwelle: mehrere Planken einer Bruecke reissen gleichzeitig
const blastBridge = village.bridges[1] ?? middleBridge;
const remainingBefore = planks.count;
const blast = planks.damageWithin(bridgeMid(blastBridge), 4, 'tester');
check(
  'eine Druckwelle reisst Planken mit',
  blast >= 2 && planks.count === remainingBefore - blast,
  `${blast} Planken`
);

// Aufraeumen: neue Runde setzt alles zurueck
planks.clear();
check('der Runden-Reset raeumt die Planken', planks.count === 0);

function bridgeMid(bridge: typeof middleBridge): { x: number; y: number; z: number } {
  const plank = bridge.planks[Math.floor(bridge.planks.length / 2)]!;
  return { x: plank.x, y: plank.y + 0.2, z: plank.z };
}

// --- Begehbarkeit der Rampe ---------------------------------------------
console.log('');
console.log('-- Rampe begehen --');

{
  const walkers = new PhysicsWorld();
  buildMapPhysics(walkers, world.map, world.terrain);
  addTreehouseStructurePhysics(walkers, village);

  const dx = ramp.to.x - ramp.from.x;
  const dz = ramp.to.z - ramp.from.z;
  const length = Math.hypot(dx, dz) || 1;
  const direction = { x: dx / length, z: dz / length };

  const handle = walkers.createCharacter({
    x: ramp.from.x - direction.x * 1.6,
    z: ramp.from.z - direction.z * 1.6,
    feetY: ramp.from.y + 0.2,
    ownerId: 'ramp-climb',
  });

  const velocity = { y: 0, grounded: false };
  let position = { x: ramp.from.x, y: ramp.from.y, z: ramp.from.z };

  for (let step = 0; step < 900; step += 1) {
    velocity.y = velocity.grounded && velocity.y <= 0 ? 0 : velocity.y + PLAYER.gravity * DELTA;
    const result = walkers.moveCharacter(handle, {
      x: direction.x * PLAYER.moveSpeed * DELTA,
      y: velocity.y * DELTA,
      z: direction.z * PLAYER.moveSpeed * DELTA,
    });
    walkers.step(DELTA);
    velocity.y = result.grounded && velocity.y <= 0 ? 0 : velocity.y;
    velocity.grounded = result.grounded;
    position = result;
    if (position.y >= ramp.to.y - 0.2) break;
  }

  check(
    'die Rampe fuehrt vom Boden auf die Veranda',
    position.y >= ramp.to.y - 0.4,
    `${position.y.toFixed(2)} von ${ramp.to.y.toFixed(2)} m`
  );
}

// --- Ergebnis ------------------------------------------------------------
// --- Respawn auf den Veranden -------------------------------------------
console.log('');
console.log('Respawn: zufaellig auf den Baumhaus-Veranden');
console.log('');

{
  const village = world.treehouses;
  const sites = village.treehouses;
  let outside = 0;
  let inCabin = 0;
  let wrongHeight = 0;
  const seen = new Set<string>();

  // Fester Zufall: 200 Ziehungen, deterministisch verteilt
  let cursor = 0;
  const random = (): number => {
    cursor = (cursor * 1103515245 + 12345) % 2147483648;
    return cursor / 2147483648;
  };
  cursor = 42;

  for (let index = 0; index < 200; index += 1) {
    const point = treehouseRespawnPoint(village, random);
    if (!point) break;

    const site = sites.find(
      (entry) => Math.hypot(point.x - entry.x, point.z - entry.z) <= entry.deckRadius + 0.01
    );
    if (!site) {
      outside += 1;
      continue;
    }
    seen.add(site.id);
    const distance = Math.hypot(point.x - site.x, point.z - site.z);
    if (distance < site.cabinHalf) inCabin += 1;
    if (Math.abs(point.y - site.deckY) > 1e-6) wrongHeight += 1;
  }

  check('jeder Respawn-Punkt liegt auf einer Veranda', outside === 0, `${outside} daneben`);
  check('niemand spawnt in der Kabine', inCabin === 0, `${inCabin} in der Wand`);
  check('Hoehe ist die Veranda (deckY)', wrongHeight === 0, `${wrongHeight} falsch`);
  check('alle Baumhaeuser kommen vor', seen.size === sites.length, `${seen.size}/${sites.length}`);
}

console.log('');
if (failures.length > 0) {
  console.log(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Pruefungen des Baumhaus-Dorfs bestanden.');
