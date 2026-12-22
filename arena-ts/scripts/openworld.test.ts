#!/usr/bin/env node
/**
 * Prueft die offene Welt (`shared/world/WorldGenerator.ts`).
 *
 * Geprueft wird, was im Spiel sonst erst auffaellt:
 * - Determinismus: gleicher Seed = gleiche Welt, anderer Seed = anderes Gelaende
 * - 480 x 480 m, Seen unter 0, Huegel bis 16 m, Berge darueber
 * - vier Festungen mit Mauern, Tuermen, Rampen, Bruecken und goldenen Truhen
 * - Startpunkte frei und auf dem Boden, Truhen auf festem Grund
 * - Sprungpads an den Festungen und auf den Gipfeln
 * - Server (globales Heightfield) und Client (Chunk-Heightfields) treffen gleich
 * - die Burg ist durch das Tor begehbar, die Mauerrampe fuehrbar
 * - die Chunk-Rechnung deckt die 480 m lueckenlos ab
 *
 * Aufruf: pnpm test:openworld
 */

import { OPEN_WORLD, PLAYER, WORLD } from '../shared/config/GameConfig.ts';
import { buildMapChests, buildMapPhysics } from '../shared/map/MapGenerator.ts';
import { pointInsideBox } from '../shared/map/ArenaLayout.ts';
import { PhysicsWorld } from '../shared/physics/PhysicsWorld.ts';
import { explosionImpulseAt } from '../shared/physics/ExplosionImpulse.ts';
import { ROCK_ARCH } from '../shared/world/Landmarks.ts';
import {
  chunkCount,
  chunkExtent,
  generateOpenWorld,
  sampleOpenHeight,
} from '../shared/world/WorldGenerator.ts';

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
const other = generateOpenWorld(SEED + 1);

const signature = (value: typeof world): string =>
  JSON.stringify({
    seed: value.seed,
    sites: value.sites,
    boxes: value.map.boxes.map((box) => [box.id, box.x, box.y, box.z, box.hx, box.hy, box.hz]),
    chests: value.map.chests,
    spawns: value.map.spawnPoints,
    bots: value.map.botSpawns,
    pads: value.jumpPads,
  });

check('gleicher Seed liefert dieselbe Welt', signature(world) === signature(twin));
check(
  'anderer Seed liefert anderes Gelaende',
  Math.abs(
    sampleOpenHeight(world.seed, 40, 40) - sampleOpenHeight(other.seed, 40, 40)
  ) > 0.2
);
check('Weltkonstante ist 480 x 480 m', WORLD.size === 480 && WORLD.halfSize === 240, `${WORLD.size} m`);
check('Karte traegt die Weltgroesse', world.map.halfSize * 2 === 480, `${world.map.halfSize * 2} m`);

// --- Landschaft ----------------------------------------------------------
console.log('');
console.log('-- Landschaft --');

const heights = world.terrain.heightSamples;
let min = Infinity;
let max = -Infinity;
for (const value of heights) {
  if (value < min) min = value;
  if (value > max) max = value;
}

check('es gibt Seen unter dem Wasserspiegel', min < -2, `min ${min.toFixed(1)} m`);
check('es gibt hohe Berge', max > OPEN_WORLD.hillHeight + 12, `max ${max.toFixed(1)} m`);
check('Wasserspiegel liegt bei 0', OPEN_WORLD.waterLevel === 0, `${OPEN_WORLD.waterLevel}`);

let water = 0;
let hills = 0;
let mountains = 0;
let total = 0;
for (let x = -WORLD.halfSize + 4; x < WORLD.halfSize - 4; x += 4) {
  for (let z = -WORLD.halfSize + 4; z < WORLD.halfSize - 4; z += 4) {
    const height = world.terrain.getHeightAt(x, z);
    total += 1;
    if (height < 0) water += 1;
    else if (height <= OPEN_WORLD.hillHeight) hills += 1;
    else mountains += 1;
  }
}

const share = (value: number): number => value / total;
check('Seen bedecken einen spuerbaren Teil', share(water) > 0.03, `${(share(water) * 100).toFixed(0)} %`);
check('Huegel sind die haeufigste Landschaft', share(hills) > 0.35, `${(share(hills) * 100).toFixed(0)} %`);
check('Berge gibt es, aber nicht ueberall', share(mountains) > 0.08 && share(mountains) < 0.5, `${(share(mountains) * 100).toFixed(0)} %`);

// --- Festungen -----------------------------------------------------------
console.log('');
console.log('-- Festungen --');

check('vier Festungen', world.map.landmarks.filter((l) => l.kind === 'fortress').length === 4);
check('vier Bauplaetze im Generator', world.sites.length === 4);

for (const site of world.sites) {
  const prefix = `f${site.index + 1}-`;
  const boxes = world.map.boxes.filter((box) => box.id.startsWith(prefix));
  const walls = boxes.filter((box) => box.id.includes('wall'));
  const towers = boxes.filter((box) => box.id.includes('tower-') && !box.id.includes('cap'));
  const bridges = boxes.filter((box) => box.id.includes('bridge'));
  const ramps = world.map.ramps.filter((ramp) => ramp.id.startsWith(prefix));
  const chests = world.map.chests.filter((chest) => chest.id.includes(prefix));

  check(
    `${site.name}: Mauern, Tuerme, Bruecken, Rampen`,
    walls.length >= 4 && towers.length >= 4 && bridges.length >= 1 && ramps.length >= 3,
    `${walls.length} Mauern, ${towers.length} Tuerme, ${bridges.length} Bruecken, ${ramps.length} Rampen`
  );
  check(`${site.name}: mehrere goldene Truhen`, chests.filter((c) => c.tier === 'golden').length >= 2, `${chests.length} Truhen`);
  check(
    `${site.name}: Plateau ist eingeebnet`,
    Math.abs(world.terrain.getHeightAt(site.x, site.z) - site.y) < 0.01 &&
      Math.abs(world.terrain.getHeightAt(site.x + 12, site.z - 9) - site.y) < 0.01,
    `${world.terrain.getHeightAt(site.x, site.z).toFixed(2)} / ${site.y.toFixed(2)}`
  );
}

check(
  'goldene Truhen stehen an den Festungen',
  world.map.chests
    // Die Arena-Truhen (Tunnel, Terrassen, Felsbogen) gehoeren nicht zu den
    // Festungen; die Festungstruhen tragen das Prefix `chest-f<N>-`.
    .filter((chest) => /^chest-f\d+-/.test(chest.id))
    .every((chest) =>
    world.sites.some((site) => Math.hypot(chest.x - site.x, chest.z - site.z) <= 40)
  ),
  `${world.map.chests.filter((c) => c.tier === 'golden').length} goldene Truhen`
);

// --- Startpunkte ---------------------------------------------------------
console.log('');
console.log('-- Startpunkte --');

const physics = new PhysicsWorld();
buildMapPhysics(physics, world.map, world.terrain);
buildMapChests(physics, world.map);

// --- Felsbogen -----------------------------------------------------------
console.log('');
console.log('-- Felsbogen --');

const arch = world.landmark;
check('es gibt ein Felsbogen-Wahrzeichen', arch.id === 'rock-arch', `${arch.label} @ ${arch.x}/${arch.z}`);
check(
  'der Felsbogen steht ueber dem Hauptsee',
  Math.hypot(arch.x - world.lake.x, arch.z - world.lake.z) < 200,
  `${Math.round(Math.hypot(arch.x - world.lake.x, arch.z - world.lake.z))} m vom See-Mittelpunkt`
);
check(
  'das Plateau des Felsbogens ist eingeebnet',
  Math.abs(world.terrain.getHeightAt(arch.x, arch.z) - arch.y) < 0.05 &&
    Math.abs(world.terrain.getHeightAt(arch.x + 8, arch.z - 6) - arch.y) < 0.05,
  `${world.terrain.getHeightAt(arch.x, arch.z).toFixed(2)} / ${arch.y.toFixed(2)}`
);

const archBoxes = world.map.boxes.filter((box) => box.id.startsWith('lm-'));
const ringBoxes = archBoxes.filter((box) => box.id.startsWith('lm-ring-') && box.role === 'solid');
check(
  'der Ring besteht aus vielen Felsbloecken',
  ringBoxes.length >= 16,
  `${ringBoxes.length} Ringbloecke, ${archBoxes.length} Teile`
);
check(
  'Krone, Holzbruecke und Rampe sind da',
  world.map.boxes.some((box) => box.id === 'lm-bridge') &&
    world.map.ramps.some((ramp) => ramp.id === 'lm-ramp')
);
check(
  'die goldene Truhe steht auf der Krone',
  world.map.chests.some(
    (chest) => chest.id === arch.chestId && Math.abs(chest.y - arch.crownY) < 0.05
  ),
  `Krone ${arch.crownY.toFixed(1)} m`
);

// Das Ringloch muss wirklich offen sein: ein Strahl quer durch die Mitte
// darf den Felsen nicht treffen.
const ringCenterY = arch.y + ROCK_ARCH.centerHeight;
const holeHit = physics.raycast(
  { x: arch.x - 24, y: ringCenterY, z: arch.z },
  { x: 1, y: 0, z: 0 },
  48
);
check(
  'das Ringloch ist offen',
  holeHit === null,
  holeHit ? `${holeHit.kind}@${holeHit.distance.toFixed(1)} m` : 'freier Durchblick'
);

const crownHit = physics.raycast(
  { x: arch.x + 0.17, y: arch.crownY + 3, z: arch.z + 0.11 },
  { x: 0, y: -1, z: 0 },
  5
);
check(
  'die Krone ist begehbar (fester Grund)',
  crownHit !== null && Math.abs(crownHit.y - (arch.crownY + 0.9)) < 0.25,
  crownHit ? `y ${crownHit.y.toFixed(2)}` : 'kein Treffer'
);

// --- Tropical Plateau ----------------------------------------------------
console.log('');
console.log('-- Tropical Plateau --');

const arena = world.plateau;
const arenaBoxes = world.map.boxes.filter((box) => box.id.startsWith('pt-'));
check('Plateau-Arena ist gebaut', arenaBoxes.length >= 60, `${arenaBoxes.length} Teile`);
check(
  'Arena hat einen Felsbogen mit goldener Truhe',
  world.map.chests.some(
    (chest) => chest.id === arena.arch.chestId && chest.tier === 'golden'
  ),
  `${arena.arch.chestId} @ ${arena.arch.crownY.toFixed(1)} m`
);

// Die seitlichen Bogenenden duerfen nicht in der Luft haengen: unter dem
// untersten Ringblock muss eine Saeule bis auf die Terrasse reichen.
const arenaRing = world.map.boxes.filter((box) => /^pt-arch-\d+$/.test(box.id));
const arenaLowest = arenaRing.reduce((low, box) => (box.y < low.y ? box : low), arenaRing[0]!);
const arenaLegs = world.map.boxes.filter((box) => box.id.startsWith('pt-arch-leg-'));
const arenaFeet = world.map.boxes.filter((box) => box.id.startsWith('pt-arch-foot-'));
check(
  'Arena-Bogen sitzt auf zwei Saeulen',
  arenaLegs.length === 2 &&
    arenaFeet.length === 2 &&
    arenaLegs.every((leg) =>
      arenaFeet.some(
        (foot) =>
          Math.abs(foot.z - leg.z) <= foot.hz + 0.05 &&
          foot.y + foot.hy >= leg.y - leg.hy - 0.05
      )
    ) &&
    arenaLegs.some((leg) => Math.abs(leg.z - arenaLowest.z) < 0.2) &&
    arenaLegs.every((leg) => leg.y + leg.hy >= arenaLowest.y - 0.6),
  `${arenaLegs.length} Saeulen, tiefster Ringblock ${arenaLowest.y.toFixed(2)} m`
);

const worldRing = world.map.boxes.filter((box) => /^lm-ring-\d+$/.test(box.id));
const worldLowest = worldRing.reduce((low, box) => (box.y < low.y ? box : low), worldRing[0]!);
const worldLegs = world.map.boxes.filter((box) => box.id.startsWith('lm-leg-'));
const worldFeet = world.map.boxes.filter((box) => box.id.startsWith('lm-foot-'));
check(
  'Welt-Felsbogen sitzt auf zwei Saeulen',
  worldLegs.length === 2 &&
    worldFeet.length === 2 &&
    worldLegs.every((leg) =>
      worldFeet.some(
        (foot) =>
          Math.abs(foot.z - leg.z) <= foot.hz + 0.05 &&
          foot.y + foot.hy >= leg.y - leg.hy - 0.05
      )
    ) &&
    worldLegs.some((leg) => Math.abs(leg.z - worldLowest.z) < 0.2) &&
    worldLegs.every((leg) => leg.y + leg.hy >= worldLowest.y - 0.6),
  `${worldLegs.length} Saeulen, tiefster Ringblock ${worldLowest.y.toFixed(2)} m`
);

// Der Tunnel muss auf Bodenhoehe wirklich durchgehen.
const tunnelX = arena.center.x + -12;
const tunnelRay = physics.raycast(
  { x: tunnelX, y: arena.baseY + 1.7, z: arena.center.z - 30 },
  { x: 0, y: 0, z: 1 },
  60
);
check(
  'der Hoehlentunnel ist durchgehend offen',
  tunnelRay === null,
  tunnelRay ? `${tunnelRay.kind}@${tunnelRay.distance.toFixed(1)} m` : 'freie Sicht'
);

const plateauPlants = world.map.plants;
check(
  'Palmen, Felsen und Blumen stehen auf den Plateaus',
  plateauPlants.filter((plant) => plant.kind === 'palm').length >= 20 &&
    plateauPlants.filter((plant) => plant.kind === 'rock').length >= 8 &&
    plateauPlants.filter((plant) => plant.kind === 'flower').length >= 50,
  `${plateauPlants.length} Pflanzen`
);

check(
  'Arena-Bruecken und Rampen sind Nav-Verbindungen',
  world.map.ramps.filter((ramp) => ramp.nav).length >= 8 &&
    world.map.decks.filter((deck) => deck.nav).length >= 5,
  `${world.map.ramps.filter((ramp) => ramp.nav).length} Rampen`
);



const spawns = [...world.map.spawnPoints];
check(
  'zwanzig Spieler-Startpunkte (Festungen + Arena)',
  world.map.spawnPoints.length === 20,
  `${world.map.spawnPoints.length}`
);
check(
  'Bot-Startpunkte: Karte und Baumhaus-Veranda gemischt',
  world.map.botSpawns.length >= 8 &&
    world.map.botSpawns.some((spawn) =>
      world.treehouses.treehouses.some(
        (site) =>
          Math.abs((spawn.y ?? -1) - site.deckY) < 0.01 &&
          Math.hypot(spawn.x - site.x, spawn.z - site.z) <= site.deckRadius
      )
    ) &&
    world.map.botSpawns.some((spawn) => spawn.y === undefined),
  `${world.map.botSpawns.length} Punkte`
);

const floating = spawns.filter((spawn) => {
  // Plateau-Spawns tragen ihre Deckhoehe; Gelaende-Spawns nicht.
  const ground = spawn.y ?? world.terrain.getHeightAt(spawn.x, spawn.z);
  const hit = physics.raycast(
    { x: spawn.x + 0.31, y: ground + 12, z: spawn.z + 0.17 },
    { x: 0, y: -1, z: 0 },
    30
  );
  return !hit || Math.abs(hit.y - ground) > 0.25;
});
check('jeder Startpunkt steht auf dem Boden', floating.length === 0, floating.map((s) => `${s.x}/${s.z}`).join(', '));

const blocked = spawns.filter((spawn) => {
  const ground = spawn.y ?? world.terrain.getHeightAt(spawn.x, spawn.z);
  return world.map.boxes.some((box) =>
    pointInsideBox({ x: spawn.x, y: ground + 1, z: spawn.z }, box)
  );
});
check('kein Startpunkt steckt in einem Bauwerk', blocked.length === 0, blocked.map((s) => `${s.x}/${s.z}`).join(', '));

const inside = spawns.every(
  (spawn) => Math.abs(spawn.x) < WORLD.halfSize - 5 && Math.abs(spawn.z) < WORLD.halfSize - 5
);
check('alle Startpunkte liegen in der Welt', inside);

// --- Truhen --------------------------------------------------------------
console.log('');
console.log('-- Truhen --');

const floatingChests = world.map.chests.filter((chest) => {
  const hit = physics.raycast({ x: chest.x + 0.23, y: chest.y + 2.4, z: chest.z + 0.19 }, { x: 0, y: -1, z: 0 }, 4);
  return !hit || Math.abs(hit.y - (chest.y + 0.9)) > 0.12;
});
check('jede Truhe steht auf festem Grund', floatingChests.length === 0, floatingChests.map((c) => c.id).join(', '));

// --- Sprungpads ----------------------------------------------------------
console.log('');
console.log('-- Sprungpads --');

const pads = world.jumpPads;
const fortressPads = pads.filter((pad) => pad.kind === 'fortress');
const peakPads = pads.filter((pad) => pad.kind === 'peak');
const courtyardPads = pads.filter((pad) => pad.kind === 'courtyard');

check('jede Festung hat ein Sprungpad', fortressPads.length === 4, `${fortressPads.length}`);
check('jede Festung hat ein Hofpad', courtyardPads.length === 4, `${courtyardPads.length}`);
check('es gibt Bergpads', peakPads.length >= 1, `${peakPads.length}`);
check(
  'Pads stehen auf dem Gelaende',
  pads.every((pad) => Math.abs(pad.y - world.terrain.getHeightAt(pad.x, pad.z)) < 0.6),
  pads.map((pad) => `${pad.kind}@${pad.y.toFixed(1)}`).join(', ')
);
check(
  'Festungspads zielen auf eine andere Festung',
  fortressPads.every((pad) =>
    world.sites.some(
      (site) => Math.hypot(site.x - pad.targetX, site.z - pad.targetZ) < 1 &&
        Math.hypot(site.x - pad.x, site.z - pad.z) > 40
    )
  )
);
check(
  'Bergpads stehen hoch',
  peakPads.every((pad) => pad.y > OPEN_WORLD.hillHeight + 5),
  peakPads.map((pad) => pad.y.toFixed(1)).join(', ')
);
check(
  'Pads haben Schub in Richtung Ziel',
  pads.every((pad) => Math.hypot(pad.pushX, pad.pushZ) > 5)
);

// --- Explosiv-Faesser und Impulse ---------------------------------------
console.log('');
console.log('-- Explosiv-Faesser --');

check('es gibt Explosiv-Faesser', world.barrels.length >= 6, `${world.barrels.length}`);
check(
  'jedes Fass steht auf dem Gelaende',
  world.barrels.every(
    (barrel) => Math.abs(barrel.y - world.terrain.getHeightAt(barrel.x, barrel.z)) < 0.35
  ),
  world.barrels.map((barrel) => `${barrel.id}@${barrel.y.toFixed(1)}`).join(', ')
);
check(
  'Faesser stehen an Festungen, Felsbogen und Seeufer',
  ['Hof', 'Felsbogen', 'Seeufer'].every((part) =>
    world.barrels.some((barrel) => barrel.note.includes(part))
  ),
  world.barrels.map((barrel) => barrel.note).join(' | ')
);

const centerBlast = explosionImpulseAt(
  { x: 10, y: 10, z: 10 },
  { x: 10, y: 10.2, z: 10 },
  6,
  15
);
const edgeBlast = explosionImpulseAt(
  { x: 10, y: 10, z: 10 },
  { x: 16.5, y: 10, z: 10 },
  6,
  15
);
check(
  'eine Explosion schlaegt nach oben',
  centerBlast.y > 8 && centerBlast.magnitude > 10,
  `y ${centerBlast.y.toFixed(1)}, |v| ${centerBlast.magnitude.toFixed(1)}`
);
check('ausserhalb des Radius gibt es keinen Impuls', edgeBlast.magnitude === 0);

// --- Physik: Server und Client ------------------------------------------
console.log('');
console.log('-- Server und Client --');

const clientPhysics = new PhysicsWorld();
const clientBodies = buildMapPhysics(clientPhysics, world.map, world.terrain, false);
check(
  'Client baut ohne globales Heightfield ein Teil weniger',
  clientBodies === buildMapPhysics(new PhysicsWorld(), world.map, world.terrain) - 1,
  `${clientBodies} Koerper`
);

const chunkPhysics = new PhysicsWorld();
for (let ix = 0; ix < chunkCount(); ix += 1) {
  const x = chunkExtent(ix);
  for (let iz = 0; iz < chunkCount(); iz += 1) {
    const z = chunkExtent(iz);
    chunkPhysics.addTerrainRegion(world.terrain, x.min, x.max, z.min, z.max);
  }
}

let mismatches = 0;
let compared = 0;

// Nur die Landschaft vergleichen - Bauwerke und Baeume stehen nur im
// Server-Heightfield-Test nicht zur Debatte und wuerden die Strahlen abfangen.
const terrainOnly = new PhysicsWorld();
terrainOnly.addTerrain(world.terrain);

for (let x = -220; x <= 220; x += 23) {
  for (let z = -220; z <= 220; z += 23) {
    const a = terrainOnly.raycast({ x: x + 0.37, y: 120, z: z + 0.61 }, { x: 0, y: -1, z: 0 }, 260);
    const b = chunkPhysics.raycast({ x: x + 0.37, y: 120, z: z + 0.61 }, { x: 0, y: -1, z: 0 }, 260);
    if (!a || !b) {
      if (a !== b) mismatches += 1;
      continue;
    }
    compared += 1;
    if (Math.abs(a.y - b.y) > 0.05) mismatches += 1;
  }
}
check('Server- und Chunk-Heightfield treffen gleich', mismatches === 0, `${mismatches} Abweichungen bei ${compared} Treffern`);
check('die Strahlen treffen die Welt', compared > 300, `${compared} Treffer`);

// --- Begehbarkeit --------------------------------------------------------
console.log('');
console.log('-- Begehbarkeit --');

function stepCharacter(
  target: PhysicsWorld,
  handle: ReturnType<PhysicsWorld['createCharacter']>,
  velocity: { y: number; grounded: boolean },
  direction: { x: number; z: number }
): { x: number; y: number; z: number; grounded: boolean } {
  let vy = velocity.y;
  if (velocity.grounded && vy <= 0) vy = 0;
  else vy += PLAYER.gravity * DELTA;

  const result = target.moveCharacter(handle, {
    x: direction.x * PLAYER.moveSpeed * DELTA,
    y: vy * DELTA,
    z: direction.z * PLAYER.moveSpeed * DELTA,
  });
  target.step(DELTA);
  velocity.y = result.grounded && vy <= 0 ? 0 : vy;
  velocity.grounded = result.grounded;
  return result;
}

{
  const site = world.sites[0]!;

  // Durch das Tor in den Hof
  const walkers = new PhysicsWorld();
  buildMapPhysics(walkers, world.map, world.terrain);

  const startZ = site.z - 36;
  const handle = walkers.createCharacter({ x: site.x, z: startZ, feetY: site.y + 0.1, ownerId: 'gate' });
  const velocity = { y: 0, grounded: false };
  let position = { x: site.x, y: site.y, z: startZ };

  for (let step = 0; step < 460; step += 1) {
    position = stepCharacter(walkers, handle, velocity, { x: 0, z: 1 });
  }

  check(
    'die Festung ist durch das Tor begehbar',
    position.z > site.z - 20,
    `z ${position.z.toFixed(1)} (Tor bei ${(site.z - 28).toFixed(1)})`
  );

  // Mauerrampe hinauf
  const ramp = world.map.ramps.find((entry) => entry.id === `f1-ramp-wall-w`);
  check('Mauerrampe vorhanden', ramp !== undefined);

  if (ramp) {
    const dx = ramp.high.x - ramp.low.x;
    const dz = ramp.high.z - ramp.low.z;
    const length = Math.hypot(dx, dz);
    const direction = { x: dx / length, z: dz / length };

    const climber = walkers.createCharacter({
      x: ramp.low.x - direction.x * 1.4,
      z: ramp.low.z - direction.z * 1.4,
      feetY: ramp.low.y + 0.1,
      ownerId: 'ramp',
    });
    const climbVelocity = { y: 0, grounded: false };
    let climbed = { x: ramp.low.x, y: ramp.low.y, z: ramp.low.z };

    for (let step = 0; step < 420; step += 1) {
      climbed = stepCharacter(walkers, climber, climbVelocity, direction);
      if (climbed.y >= ramp.high.y - 0.25) break;
    }

    check(
      'die Mauerrampe fuehrt auf den Wehrgang',
      climbed.y >= ramp.high.y - 0.35,
      `${climbed.y.toFixed(2)} von ${ramp.high.y.toFixed(2)} m`
    );
  }

  // Durch den Bogen: der Durchgang am Boden muss frei sein.
  const archWalk = walkers.createCharacter({
    x: arch.x - 9,
    z: arch.z,
    feetY: arch.y + 0.1,
    ownerId: 'arch-walk',
  });
  const archVelocity = { y: 0, grounded: false };
  let archPosition = { x: arch.x - 9, y: arch.y, z: arch.z };

  for (let step = 0; step < 220; step += 1) {
    archPosition = stepCharacter(walkers, archWalk, archVelocity, { x: 1, z: 0 });
  }

  check(
    'man kann durch den Felsbogen laufen',
    archPosition.x > arch.x + 4,
    `x ${archPosition.x.toFixed(1)} (Bogenmitte ${arch.x.toFixed(1)})`
  );

  // Die Holzrampe zur Krone muss begehbar sein.
  const archRamp = world.map.ramps.find((entry) => entry.id === 'lm-ramp');
  check('die Felsbogen-Rampe ist da', archRamp !== undefined);

  if (archRamp) {
    const dx = archRamp.high.x - archRamp.low.x;
    const dz = archRamp.high.z - archRamp.low.z;
    const length = Math.hypot(dx, dz) || 1;
    const direction = { x: dx / length, z: dz / length };

    const archClimber = walkers.createCharacter({
      x: archRamp.low.x - direction.x * 1.4,
      z: archRamp.low.z - direction.z * 1.4,
      feetY: archRamp.low.y + 0.1,
      ownerId: 'arch-ramp',
    });
    const archClimbVelocity = { y: 0, grounded: false };
    let archClimbed = { x: archRamp.low.x, y: archRamp.low.y, z: archRamp.low.z };

    for (let step = 0; step < 520; step += 1) {
      archClimbed = stepCharacter(walkers, archClimber, archClimbVelocity, direction);
      if (archClimbed.y >= archRamp.high.y - 0.25) break;
    }

    check(
      'die Rampe fuehrt zur Holzbruecke',
      archClimbed.y >= archRamp.high.y - 0.4,
      `${archClimbed.y.toFixed(2)} von ${archRamp.high.y.toFixed(2)} m`
    );
  }
}

// --- Plateau begehen -----------------------------------------------------
{
  const plateauWalkers = new PhysicsWorld();
  buildMapPhysics(plateauWalkers, world.map, world.terrain);

  // 1. Durch den Hoehlentunnel laufen
  const tunnelStartZ = arena.center.z - 30;
  const tunnelHandle = plateauWalkers.createCharacter({
    x: arena.center.x - 12,
    z: tunnelStartZ,
    feetY: arena.baseY + 0.1,
    ownerId: 'tunnel-walk',
  });
  const tunnelVelocity = { y: 0, grounded: false };
  let tunnelPos = { x: arena.center.x - 12, y: arena.baseY, z: tunnelStartZ };

  for (let step = 0; step < 460; step += 1) {
    tunnelPos = stepCharacter(plateauWalkers, tunnelHandle, tunnelVelocity, { x: 0, z: 1 });
  }

  check(
    'man kann unter dem Plateau hindurchlaufen',
    tunnelPos.z > arena.center.z + 8,
    `z ${tunnelPos.z.toFixed(1)}`
  );

  // 2. Die Holzbruecke vom Hauptplateau zur Nordterrasse hinauf
  const northBridge = world.map.ramps.find((ramp) => ramp.id === 'pt-bridge-north');
  check('die Nordbruecke ist eine Rampe', northBridge !== undefined);

  if (northBridge) {
    const bridgeClimber = plateauWalkers.createCharacter({
      x: northBridge.low.x,
      z: northBridge.low.z - 3,
      feetY: northBridge.low.y + 0.1,
      ownerId: 'plateau-bridge',
    });
    const bridgeVelocity = { y: 0, grounded: false };
    let bridgePos = { x: northBridge.low.x, y: northBridge.low.y, z: northBridge.low.z };

    for (let step = 0; step < 420; step += 1) {
      bridgePos = stepCharacter(plateauWalkers, bridgeClimber, bridgeVelocity, { x: 0, z: 1 });
      if (bridgePos.y >= northBridge.high.y - 0.2) break;
    }

    check(
      'die Nordbruecke fuehrt auf die Terrasse',
      bridgePos.y >= northBridge.high.y - 0.35,
      `${bridgePos.y.toFixed(2)} von ${northBridge.high.y.toFixed(2)} m`
    );
  }

  // 3. Die Rampe zur Felsbogen-Krone
  const arenaArchRamp = world.map.ramps.find((ramp) => ramp.id === 'pt-arch-ramp');
  check('die Felsbogen-Rampe der Arena ist da', arenaArchRamp !== undefined);

  if (arenaArchRamp) {
    const dx = arenaArchRamp.high.x - arenaArchRamp.low.x;
    const length = Math.abs(dx) || 1;
    const direction = { x: dx / length, z: 0 };
    const climber = plateauWalkers.createCharacter({
      x: arenaArchRamp.low.x - direction.x * 2,
      z: arenaArchRamp.low.z,
      feetY: arenaArchRamp.low.y + 0.1,
      ownerId: 'plateau-arch',
    });
    const velocity = { y: 0, grounded: false };
    let climbed = { x: arenaArchRamp.low.x, y: arenaArchRamp.low.y, z: arenaArchRamp.low.z };

    for (let step = 0; step < 700; step += 1) {
      climbed = stepCharacter(plateauWalkers, climber, velocity, direction);
      if (climbed.y >= arenaArchRamp.high.y - 0.2) break;
    }

    check(
      'die Rampe fuehrt auf die Felsbogen-Krone',
      climbed.y >= arenaArchRamp.high.y - 0.4,
      `${climbed.y.toFixed(2)} von ${arenaArchRamp.high.y.toFixed(2)} m`
    );
  }
}

// --- Chunks --------------------------------------------------------------
console.log('');
console.log('-- Chunks --');

check('acht Chunks je Kante', chunkCount() === 8, `${chunkCount()}`);

const first = chunkExtent(0);
const last = chunkExtent(chunkCount() - 1);
check('Chunks beginnen an der Weltkante', Math.abs(first.min + WORLD.halfSize) < 1e-9);
check('Chunks enden an der Weltkante', Math.abs(last.max - WORLD.halfSize) < 1e-9);

let gap = 0;
let covered = 0;
for (let index = 0; index < chunkCount(); index += 1) {
  const current = chunkExtent(index);
  covered += current.max - current.min;
  if (index === 0) continue;
  const previous = chunkExtent(index - 1);
  if (Math.abs(previous.max - current.min) > 1e-9) gap += 1;
}
check('Chunks decken die Welt lueckenlos ab', gap === 0 && Math.abs(covered - WORLD.size) < 1e-9, `${covered} m`);

// --- Ergebnis ------------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.log(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.log(` - ${failure}`);
  process.exit(1);
}

console.log('Alle Pruefungen der offenen Welt bestanden.');
