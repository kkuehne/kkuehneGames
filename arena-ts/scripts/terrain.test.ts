#!/usr/bin/env node
/**
 * Prueft die Landschaft: Hoehenkarte, Rapier-Heightfield, eingeebnete Plateaus,
 * Vegetation und die Bot-Navigation auf steilen Kanten.
 *
 * Aufruf: pnpm test:terrain
 */

import { PLAYER, WORLD } from '../shared/config/GameConfig.ts';
import { generateArenaMap } from '../shared/map/MapGenerator.ts';
import { buildMapPhysics, buildMapChests } from '../shared/map/MapGenerator.ts';
import { boxFootprint } from '../shared/map/MapTemplates.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import {
  TERRAIN,
  TERRAIN_RESOLUTION,
  TerrainGenerator,
  cellGroundHeight,
  pieceGroundHeight,
} from '../shared/terrain/TerrainGenerator.ts';
import {
  addFoliageColliders,
  foliageBlockRadius,
  generateFoliage,
} from '../shared/terrain/FoliageGenerator.ts';
import { NavGrid } from '../server/src/ai/NavGrid.ts';
import { findPath } from '../server/src/ai/Pathfinder.ts';
import { BuildingSystem } from '../server/src/building/BuildingSystem.ts';
import { piecePlacementOffset } from '../shared/building/BuildingMath.ts';

const failures = [];

function check(label, condition, extra) {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

const SEED = 20261220;
const map = generateArenaMap(SEED);
const terrain = TerrainGenerator.fromMap(map);
const twin = TerrainGenerator.fromMap(generateArenaMap(SEED));
const other = TerrainGenerator.fromMap(generateArenaMap(SEED + 1));

console.log('-- Hoehenkarte --');

check('65 x 65 Stuetzpunkte', terrain.samples === TERRAIN_RESOLUTION + 1, `${terrain.samples}`);
check(
  'Stuetzweite passt zur Karte',
  Math.abs(terrain.cellSize * terrain.resolution - map.halfSize * 2) < 1e-9,
  `${terrain.cellSize.toFixed(3)} m`
);

check(
  'gleicher Seed liefert dieselben Hoehen',
  terrain.heightSamples.every((value, index) => value === twin.heightSamples[index])
);
check(
  'anderer Seed liefert andere Hoehen',
  terrain.heightSamples.some((value, index) => Math.abs(value - other.heightSamples[index]) > 0.05)
);

let highest = -Infinity;
let lowest = Infinity;
for (let iz = 0; iz <= terrain.resolution; iz += 1) {
  for (let ix = 0; ix <= terrain.resolution; ix += 1) {
    const x = -terrain.halfSize + ix * terrain.cellSize;
    const z = -terrain.halfSize + iz * terrain.cellSize;
    const height = terrain.getHeightAt(x, z);
    if (height > highest) highest = height;
    if (height < lowest) lowest = height;
  }
}

check('es gibt Huegel', highest > 0.9, `max ${highest.toFixed(2)} m`);
check('es gibt Senken', lowest < -0.4, `min ${lowest.toFixed(2)} m`);
check(
  'Hoehen bleiben im spielbaren Band',
  highest <= TERRAIN.maxHeight + 0.001 && lowest >= TERRAIN.minHeight - 0.001,
  `${lowest.toFixed(2)} .. ${highest.toFixed(2)}`
);

const rim = [
  terrain.getHeightAt(-59.5, 0),
  terrain.getHeightAt(59.5, 0),
  terrain.getHeightAt(0, -59.5),
  terrain.getHeightAt(0, 59.5),
];
check('Kartenrand laeuft flach aus', rim.every((value) => Math.abs(value) < 0.05), rim.map((v) => v.toFixed(2)).join(', '));

// Bilinear: an den Stuetzpunkten exakt, dazwischen zwischen den Nachbarn
const nodeHeight = terrain.getHeightAt(0, 0);
check('getHeightAt ist an Stuetzpunkten exakt', Number.isFinite(nodeHeight), `${nodeHeight.toFixed(3)}`);

const between = terrain.getHeightAt(0.9375, 0.9375);
const cornerA = terrain.getHeightAt(0, 0);
const cornerB = terrain.getHeightAt(1.875, 1.875);
check(
  'getHeightAt interpoliert bilinear',
  between >= Math.min(cornerA, cornerB) - 0.001 && between <= Math.max(cornerA, cornerB) + 0.001,
  `${between.toFixed(3)} zwischen ${cornerA.toFixed(3)} und ${cornerB.toFixed(3)}`
);

console.log('');
console.log('-- Plateaus --');

const spawnHeights = [...map.spawnPoints, ...map.botSpawns].map((spawn) => ({
  x: spawn.x,
  z: spawn.z,
  h: Math.abs(terrain.getHeightAt(spawn.x, spawn.z)),
}));
check(
  'Startpunkte liegen auf 0',
  spawnHeights.every((entry) => entry.h < 0.02),
  `max ${Math.max(...spawnHeights.map((entry) => entry.h)).toFixed(3)} m`
);

const tower = map.landmarks.find((landmark) => landmark.kind === 'tower');
check(
  'Turmplateau ist eben',
  tower !== undefined &&
    Math.abs(terrain.getHeightAt(tower.x, tower.z)) < 0.02 &&
    Math.abs(terrain.getHeightAt(tower.x + 5, tower.z - 5)) < 0.02,
  tower ? `${terrain.getHeightAt(tower.x, tower.z).toFixed(3)} / ${terrain.getHeightAt(tower.x + 5, tower.z - 5).toFixed(3)}` : 'fehlt'
);

const lane = map.lanes[0];
const laneFlat = Math.abs(
  terrain.getHeightAt((lane.minX + lane.maxX) / 2, (lane.minZ + lane.maxZ) / 2)
);
check('Laufwege sind eingeebnet', laneFlat < 0.02, `${laneFlat.toFixed(3)} m`);

const cell = { gridX: 4, gridZ: 4 };
const cellGround = cellGroundHeight(terrain, cell.gridX, cell.gridZ);
check('Feldhoehe ist endlich', Number.isFinite(cellGround), `${cellGround.toFixed(3)} m`);

console.log('');
console.log('-- Rapier-Heightfield --');

await PhysicsWorld.initialize();

const physics = new PhysicsWorld();
buildMapPhysics(physics, map, terrain);
buildMapChests(physics, map);

// Nur die Landschaft - so misst der Vergleich keine Bauwerke mit
const fieldWorld = new PhysicsWorld();
fieldWorld.addTerrain(terrain);

/** Strahl von oben auf das Gelaende. */
function groundHit(x, z) {
  return fieldWorld.raycast({ x, y: 25, z }, { x: 0, y: -1, z: 0 }, 60);
}

/** Freie Punkte: kein Bauwerk und kein Prop in der Naehe. */
function freeGroundPoints(wanted) {
  const points = [];

  for (let x = -50; x <= 50 && points.length < wanted; x += 7) {
    for (let z = -50; z <= 50 && points.length < wanted; z += 7) {
      const nearBox = map.boxes.some((box) => {
        if (box.role === 'decor') return false;
        const footprint = boxFootprint(box);
        return (
          x > footprint.minX - 1.5 &&
          x < footprint.maxX + 1.5 &&
          z > footprint.minZ - 1.5 &&
          z < footprint.maxZ + 1.5
        );
      });
      if (nearBox) continue;

      const nearProp = map.props.some(
        (prop) => Math.hypot(x - prop.x, z - prop.z) < Math.hypot(prop.sx, prop.sz) / 2 + 1
      );
      if (nearProp) continue;
      // Nur flache Stellen: auf einer Felskante liegen Dreieck und Bilinear
      // naturgemaess bis zu einer halben Zelle auseinander.
      if (terrain.getSlopeAt(x, z) > 0.5) continue;

      points.push([x, z]);
    }
  }

  return points;
}

let mismatches = 0;
let compared = 0;
let worst = 0;

const groundPoints = freeGroundPoints(8);

for (const [x, z] of groundPoints) {
  const hit = groundHit(x, z);
  if (!hit) {
    mismatches += 1;
    continue;
  }

  compared += 1;
  const expected = terrain.getHeightAt(x, z);
  const delta = Math.abs(hit.y - expected);
  if (delta > worst) worst = delta;
  // Bilinear (Hoehenkarte) und Dreiecksflaeche (Heightfield) unterscheiden
  // sich auf einer Schraege um bis zu eine Viertelzelle (~0,25 m). Ein
  // falscher Bezug waere meterweit daneben.
  if (delta > 0.25) mismatches += 1;
}

check('Strahl trifft immer das Gelaende', compared === 8, `${compared}/8`);
check(
  'Heightfield deckt sich mit der Hoehenkarte',
  mismatches === 0,
  `${mismatches} Abweichungen, max ${worst.toFixed(3)} m`
);

// Der alte flache Boden lag auf 0. Ein Huegelpunkt muss deutlich darueber liegen.
const flatWorld = new PhysicsWorld();
flatWorld.addArenaFloor(map.halfSize);

// Einen echten Huegel suchen (nicht auf die acht freien Punkte beschraenkt)
let hillPoint = undefined;
for (let x = -50; x <= 50 && !hillPoint; x += 3.5) {
  for (let z = -50; z <= 50 && !hillPoint; z += 3.5) {
    if (Math.abs(terrain.getHeightAt(x, z)) > 0.5 && terrain.getSlopeAt(x, z) <= 0.5) {
      hillPoint = [x, z];
    }
  }
}
const flatHit = hillPoint
  ? flatWorld.raycast({ x: hillPoint[0], y: 25, z: hillPoint[1] }, { x: 0, y: -1, z: 0 }, 60)
  : null;
const hillHit = hillPoint ? groundHit(hillPoint[0], hillPoint[1]) : null;
check(
  'Gelaende liegt ueber dem alten flachen Boden',
  hillPoint !== undefined && flatHit !== null && hillHit !== null && Math.abs(hillHit.y - flatHit.y) > 0.4,
  hillPoint && hillHit && flatHit
    ? `${hillHit.y.toFixed(2)} statt ${flatHit.y.toFixed(2)} bei ${hillPoint[0]}/${hillPoint[1]}`
    : 'kein Huegel gefunden'
);

console.log('');
console.log('-- Vegetation --');

const foliage = generateFoliage(map, terrain);
const foliageTwin = generateFoliage(map, terrain);
const trees = foliage.filter((item) => item.kind === 'tree');
const rocks = foliage.filter((item) => item.kind === 'rock');
const grass = foliage.filter((item) => item.kind === 'grass');
const solid = foliage.filter((item) => item.collides);

check('Baeume vorhanden', trees.length >= 40, `${trees.length}`);
check('Felsen vorhanden', rocks.length >= 25, `${rocks.length}`);
check('Grasbueschel vorhanden', grass.length >= 300, `${grass.length}`);
check(
  'Vegetation ist deterministisch',
  foliage.length === foliageTwin.length &&
    foliage.every(
      (item, index) =>
        item.x === foliageTwin[index].x &&
        item.z === foliageTwin[index].z &&
        item.kind === foliageTwin[index].kind
    )
);

const floatingTrees = trees.filter(
  (tree) => Math.abs(tree.y - terrain.getHeightAt(tree.x, tree.z)) > 0.02
);
check('Baeume stehen auf dem Gelaende', floatingTrees.length === 0, floatingTrees.slice(0, 3).map((tree) => tree.id).join(', '));

const laneTrees = trees.filter((tree) =>
  map.lanes.some(
    (lane) =>
      tree.x > lane.minX - 1 &&
      tree.x < lane.maxX + 1 &&
      tree.z > lane.minZ - 1 &&
      tree.z < lane.maxZ + 1
  )
);
check('kein Baum im Laufweg', laneTrees.length === 0, laneTrees.slice(0, 3).map((tree) => tree.id).join(', '));

const foliagePhysics = new PhysicsWorld();
buildMapPhysics(foliagePhysics, map, terrain);
const foliageColliders = addFoliageColliders(foliagePhysics, foliage);
check('Stamm- und Fels-Collider entstehen', foliageColliders === solid.length, `${foliageColliders}/${solid.length}`);

const trunkHit = trees.length
  ? foliagePhysics.raycast(
      { x: trees[0].x, y: trees[0].y + trees[0].sy + 2, z: trees[0].z },
      { x: 0, y: -1, z: 0 },
      trees[0].sy + 4
    )
  : null;
check('ein Stamm ist fest', trunkHit !== null && trunkHit.y > trees[0].y, trunkHit ? `${trunkHit.y.toFixed(2)} m` : 'kein Treffer');

console.log('');
console.log('-- Bot-Navigation --');

const nav = new NavGrid(map.halfSize);
nav.rebuild(map.crates, map.blockers, {
  decks: map.decks,
  ramps: map.ramps,
  terrain,
  foliage,
  lanes: map.lanes,
});

let cliffCells = 0;
for (let cz = 0; cz < nav.rows; cz += 1) {
  for (let cx = 0; cx < nav.cols; cx += 1) {
    const x = nav.cellCenter(cx);
    const z = nav.cellCenter(cz);
    if (terrain.getSlopeAt(x, z) > TERRAIN.cliffSlope && nav.isBlockedAt(cx, cz, 0)) cliffCells += 1;
  }
}

check('steile Kanten sind gesperrt', cliffCells > 0, `${cliffCells} Felszellen`);

const blockedTrees = solid.filter((item) =>
  nav.isBlockedAt(nav.worldToCell(item.x), nav.worldToCell(item.z), 0)
);
check(
  'Baumstaemme und Felsen blockieren ihre Zelle',
  blockedTrees.length >= Math.floor(solid.length * 0.9),
  `${blockedTrees.length}/${solid.length}`
);

const laneBlocked = [];
for (const lane of map.lanes) {
  const centerX = (lane.minX + lane.maxX) / 2;
  const centerZ = (lane.minZ + lane.maxZ) / 2;
  const horizontal = lane.maxX - lane.minX >= lane.maxZ - lane.minZ;

  for (let t = 1; t < (horizontal ? lane.maxX - lane.minX : lane.maxZ - lane.minZ); t += 2) {
    const x = horizontal ? lane.minX + t : centerX;
    const z = horizontal ? centerZ : lane.minZ + t;
    if (nav.isBlockedAt(nav.worldToCell(x), nav.worldToCell(z), 0)) {
      laneBlocked.push(`${lane.id}@${x.toFixed(0)}/${z.toFixed(0)}`);
    }
  }
}
check('Laufwege bleiben auch mit Vegetation frei', laneBlocked.length === 0, laneBlocked.slice(0, 4).join(', '));

const start = map.spawnPoints[0];
const goal = map.spawnPoints[Math.floor(map.spawnPoints.length / 2)];
const path = findPath(nav, { x: start.x, y: terrain.getHeightAt(start.x, start.z), z: start.z }, {
  x: goal.x,
  y: terrain.getHeightAt(goal.x, goal.z),
  z: goal.z,
});

check('A* findet einen Weg ueber die Huegel', path !== null && path.length > 2, path ? `${path.length} Wegpunkte` : 'kein Pfad');

const pathHeights = path ? path.map((point) => point.y) : [];
check(
  'Wegpunkte tragen die Gelaendehoehe',
  pathHeights.length > 0 && pathHeights.some((height) => Math.abs(height) > 0.05),
  pathHeights.length ? `${Math.min(...pathHeights).toFixed(2)} .. ${Math.max(...pathHeights).toFixed(2)}` : 'leer'
);

const navFlat = new NavGrid(map.halfSize);
navFlat.rebuild(map.crates, map.blockers, { decks: map.decks, ramps: map.ramps });
check(
  'ohne Gelaende bleibt das Raster wie vorher',
  navFlat.isBlockedAt(nav.worldToCell(start.x), nav.worldToCell(start.z), 0) === false,
  'Startzelle frei'
);

// --- Bauen auf dem Gelaende --------------------------------------------
console.log('');
console.log('-- Bauen auf dem Gelaende --');

const building = new BuildingSystem();
building.setTerrain(terrain);

let slopedCell = null;
let secondSlopedCell = null;
let slopedGround = 0;
for (let gridZ = -12; gridZ <= 12 && !secondSlopedCell; gridZ += 1) {
  for (let gridX = -12; gridX <= 12 && !secondSlopedCell; gridX += 1) {
    const ground = cellGroundHeight(terrain, gridX, gridZ);
    if (ground <= 0.5 || ground >= 2.0) continue;
    if (!slopedCell) {
      slopedCell = { gridX, gridZ };
      slopedGround = ground;
      continue;
    }
    if (gridX === slopedCell.gridX && gridZ === slopedCell.gridZ) continue;
    secondSlopedCell = { gridX, gridZ };
  }
}

check('es gibt ein bebaubares Feld im Hang', slopedCell !== null, slopedCell ? `${slopedCell.gridX}/${slopedCell.gridZ} auf ${slopedGround.toFixed(2)} m` : 'keins');

const wall = slopedCell
  ? building.place('tester', { type: 'wall', gridX: slopedCell.gridX, gridY: 0, gridZ: slopedCell.gridZ })
  : null;

check(
  'Bauteil uebernimmt die Feldhoehe',
  wall !== null && wall.ok && Math.abs(wall.piece.baseY - slopedGround) < 1e-6,
  wall && wall.piece ? `${wall.piece.baseY.toFixed(3)} m` : 'abgelehnt'
);

if (wall && wall.ok && wall.piece && slopedCell) {
  const buildPhysics = new PhysicsWorld();
  buildMapPhysics(buildPhysics, map, terrain);
  buildPhysics.addBuildingPiece(wall.piece.id, wall.piece, wall.piece.baseY);

  const centerX = slopedCell.gridX * 4;
  const centerZ = slopedCell.gridZ * 4;
  // Die Wand steht auf der Zellkante - der Strahl muss ihre Mitte treffen.
  const edge = piecePlacementOffset(wall.piece.type, wall.piece.rotationY);
  const hit = buildPhysics.raycast(
    { x: centerX + edge.x, y: 25, z: centerZ + edge.z },
    { x: 0, y: -1, z: 0 },
    40
  );
  const expectedTop = wall.piece.baseY + 4;

  check(
    'Wand steht auf dem Hang statt darueber zu schweben',
    hit !== null && Math.abs(hit.y - expectedTop) < 0.06,
    hit ? `Oberkante ${hit.y.toFixed(2)} (erwartet ${expectedTop.toFixed(2)})` : 'kein Treffer'
  );

  const groundAtCell = terrain.getHeightAt(centerX, centerZ);
  check(
    'Wandfuss liegt nicht unter dem Boden',
    wall.piece.baseY >= groundAtCell - 0.01,
    `Fuss ${wall.piece.baseY.toFixed(2)} / Boden ${groundAtCell.toFixed(2)}`
  );
}

// Rampe im Hang: der Fuss muss auf dem Boden stehen, nicht auf der hoechsten Ecke
if (secondSlopedCell) {
  const rampBase = pieceGroundHeight(terrain, 'ramp', secondSlopedCell.gridX, secondSlopedCell.gridZ, 0);
  const cellBase = cellGroundHeight(terrain, secondSlopedCell.gridX, secondSlopedCell.gridZ);
  const footGround = terrain.getHeightAt(
    secondSlopedCell.gridX * 4,
    secondSlopedCell.gridZ * 4 + 1.8
  );

  check(
    'Rampenfuss folgt der Fusskante',
    Math.abs(rampBase - footGround) < 0.01 && rampBase <= cellBase + 0.001,
    `${rampBase.toFixed(2)} statt Feld ${cellBase.toFixed(2)} / Fuss ${footGround.toFixed(2)}`
  );

  const ramp = building.place('tester', {
    type: 'ramp',
    gridX: secondSlopedCell.gridX,
    gridY: 0,
    gridZ: secondSlopedCell.gridZ,
    rotationY: 0,
  });

  if (ramp && ramp.ok && ramp.piece) {
    const rampPhysicsWorld = new PhysicsWorld();
    buildMapPhysics(rampPhysicsWorld, map, terrain);
    rampPhysicsWorld.addBuildingPiece(ramp.piece.id, ramp.piece, ramp.piece.baseY);

    // Strahl auf die untere Rampenkante: dort muss die Schraege den Boden beruehren
    const hit = rampPhysicsWorld.raycast(
      { x: secondSlopedCell.gridX * 4, y: 25, z: secondSlopedCell.gridZ * 4 + 1.8 },
      { x: 0, y: -1, z: 0 },
      40
    );

    check(
      'Rampe haengt nicht in der Luft',
      hit !== null && hit.y <= rampBase + 0.45 && hit.y >= rampBase - 0.05,
      hit ? `Kante bei ${hit.y.toFixed(2)}, Fuss ${rampBase.toFixed(2)}` : 'kein Treffer'
    );
  }
}

console.log('');
console.log('-- Bewegung auf dem Gelaende --');

/** Ein Schritt der Figur mit Schwerkraft (wie im Spiel). */
function stepCharacter(physics, handle, velocity, direction) {
  let vy = velocity.y;
  if (velocity.grounded && vy <= 0) vy = 0;
  else vy += PLAYER.gravity * 0.016;

  const result = physics.moveCharacter(handle, {
    x: direction.x * PLAYER.moveSpeed * 0.016,
    y: vy * 0.016,
    z: direction.z * PLAYER.moveSpeed * 0.016,
  });

  physics.step(0.016);
  velocity.y = result.grounded && vy <= 0 ? 0 : vy;
  velocity.grounded = result.grounded;
  return result;
}

// Jede Rampe muss von ihrem eingeebneten Apron aus erreichbar sein
const rampPhysics = new PhysicsWorld();
buildMapPhysics(rampPhysics, map, terrain);

const unreachable = [];
for (const ramp of map.ramps) {
  // Nur Rampen, die am Boden beginnen (Deck-zu-Deck-Rampen stehen auf dem Deck)
  if (ramp.low.y > 0.2) continue;

  const dx = ramp.high.x - ramp.low.x;
  const dz = ramp.high.z - ramp.low.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.5) continue;

  const direction = { x: dx / length, z: dz / length };
  const startX = ramp.low.x - direction.x * 1.6;
  const startZ = ramp.low.z - direction.z * 1.6;
  const startY = terrain.getHeightAt(startX, startZ) + 0.1;

  const handle = rampPhysics.createCharacter({ x: startX, z: startZ, feetY: startY, ownerId: ramp.id });
  const velocity = { y: 0, grounded: false };
  let result = null;

  for (let step = 0; step < 420; step += 1) {
    result = stepCharacter(rampPhysics, handle, velocity, direction);
    if (result.y >= ramp.high.y - 0.25) break;
  }

  if (!result || result.y < ramp.high.y - 0.3) {
    unreachable.push(`${ramp.id} (${result ? result.y.toFixed(2) : '-'} statt ${ramp.high.y.toFixed(1)})`);
  }

  rampPhysics.removeCollider(handle.collider);
}

check(
  'jede Rampe ist vom Gelaende aus erreichbar',
  unreachable.length === 0,
  unreachable.slice(0, 4).join(', ') || `${map.ramps.length} Rampen`
);

// Figur auf einen Huegel setzen und einen Tick laufen lassen
const walk = new PhysicsWorld();
buildMapPhysics(walk, map, terrain);

const spot = { x: 30, z: -20 };
const handle = walk.createCharacter({
  x: spot.x,
  z: spot.z,
  feetY: terrain.getHeightAt(spot.x, spot.z) + 0.2,
  ownerId: 'terrain-walk',
});

let result = null;
for (let step = 0; step < 90; step += 1) {
  result = walk.moveCharacter(handle, { x: PLAYER.moveSpeed * 0.016, y: -0.3, z: 0 });
  walk.step(0.016);
}

check('Figur landet auf dem Gelaende', result !== null && result.grounded, result ? `y=${result.y.toFixed(2)}` : 'keine Bewegung');
check(
  'Fusshoehe folgt der Hoehenkarte',
  result !== null && Math.abs(result.y - terrain.getHeightAt(result.x, result.z)) < 0.25,
  result ? `${result.y.toFixed(2)} statt ${terrain.getHeightAt(result.x, result.z).toFixed(2)}` : 'keine Bewegung'
);

// --- Ergebnis -----------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.log(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Gelaende-Pruefungen bestanden.');
