/**
 * FoliageGenerator - deterministische Vegetation auf der Landschaft.
 *
 * Baeume, Felsen und Grasbueschel werden aus dem Karten-Seed gewuerfelt und
 * gegen alles geprueft, was schon da ist: Bauwerke, Deckung, Truhen, Laufwege,
 * Startpunkte und die Decks der Bruecken. Server und Client erzeugen damit
 * **dieselbe** Liste - der Client zeichnet sie als `InstancedMesh`, beide
 * Seiten bauen dieselben Stamm- und Fels-Collider, und das NavGrid sperrt
 * genau diese Stellen.
 *
 * Grosse Objekte (Baeume, grosse Felsen) bekommen einen Collider und blockieren
 * die Bot-Navigation. Gras ist reine Deko: kein Collider, kein Schatten.
 */

import { PLAYER } from '../config/GameConfig';
import { boxFootprint, type ArenaMap } from '../map/MapTemplates';
import { SeededRandom } from '../map/MapGenerator';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

import { TERRAIN, type TerrainGenerator } from './TerrainGenerator';

export type FoliageKind = 'tree' | 'palm' | 'rock' | 'grass' | 'flower';

/** Ein Baum, Fels oder Grasbueschel. */
export interface FoliageInstance {
  readonly id: string;
  readonly kind: FoliageKind;
  /** Standpunkt am Boden */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Volle Masse (Hoehe, Breite, Tiefe) */
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  /** Drehung um Y in Grad */
  readonly rotY: number;
  /** true = traegt einen Collider und blockiert die Bot-Navigation */
  readonly collides: boolean;
  /** Radius des Koerpers in der XZ-Ebene (0 bei Gras) */
  readonly radius: number;
  /** Hoehe des Koerpers ueber dem Boden (0 bei Gras) */
  readonly height: number;
  /** Bluetenfarbe (nur `flower`) */
  readonly color?: number;
}

/**
 * Wie viele Objekte je Art hoechstens entstehen (Basis: 120-m-Karte).
 *
 * Die Zahlen werden mit der Kartenflaeche skaliert - die offene Welt (480 m)
 * hat sechzehnmal so viel Platz. Gras ist reine Deko und waechst nur mit der
 * halben Dichte mit, sonst kostet die grosse Welt mehr als sie zeigt.
 */
export const FOLIAGE = {
  trees: 78,
  palms: 34,
  rocks: 58,
  grass: 760,
  flowers: 240,
  grassDensity: 0.5,
  /** Hoechste Steigung, auf der noch ein Baum steht (tan) */
  treeSlope: 0.8,
  rockSlope: 1.4,
  grassSlope: 1.6,
} as const;

interface Occupancy {
  cellSize: number;
  cols: number;
  half: number;
  cells: Uint8Array;
}

function createOccupancy(half: number, cellSize = 2): Occupancy {
  const cols = Math.max(1, Math.ceil((half * 2) / cellSize));
  return { cellSize, cols, half, cells: new Uint8Array(cols * cols) };
}

function occupancyIndex(grid: Occupancy, x: number, z: number): number {
  const cx = Math.round((x + grid.half) / grid.cellSize);
  const cz = Math.round((z + grid.half) / grid.cellSize);
  if (cx < 0 || cz < 0 || cx >= grid.cols || cz >= grid.cols) return -1;
  return cz * grid.cols + cx;
}

/** Ist der Platz im Umkreis schon belegt? */
function isOccupied(grid: Occupancy, x: number, z: number, radius: number): boolean {
  const span = Math.max(1, Math.ceil(radius / grid.cellSize));
  const cx = Math.round((x + grid.half) / grid.cellSize);
  const cz = Math.round((z + grid.half) / grid.cellSize);

  for (let dz = -span; dz <= span; dz += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      const ix = cx + dx;
      const iz = cz + dz;
      if (ix < 0 || iz < 0 || ix >= grid.cols || iz >= grid.cols) continue;
      if (grid.cells[iz * grid.cols + ix] === 0) continue;

      const wx = -grid.half + ix * grid.cellSize;
      const wz = -grid.half + iz * grid.cellSize;
      if (Math.hypot(wx - x, wz - z) < radius + grid.cellSize) return true;
    }
  }

  return false;
}

function occupy(grid: Occupancy, x: number, z: number): void {
  const index = occupancyIndex(grid, x, z);
  if (index >= 0) grid.cells[index] = 1;
}

/** Freiraum gegen Karte, Laufwege, Bauwerke, Decks und Anker. */
function isFreeSpot(map: ArenaMap, x: number, z: number, radius: number): boolean {
  const rim = map.halfSize - 2;
  if (Math.abs(x) + radius > rim || Math.abs(z) + radius > rim) return false;

  for (const lane of map.lanes) {
    if (
      x > lane.minX - radius - 3 &&
      x < lane.maxX + radius + 3 &&
      z > lane.minZ - radius - 3 &&
      z < lane.maxZ + radius + 3
    ) {
      return false;
    }
  }

  for (const box of map.boxes) {
    if (box.role === 'decor') continue;
    const footprint = boxFootprint(box);
    if (
      x > footprint.minX - radius &&
      x < footprint.maxX + radius &&
      z > footprint.minZ - radius &&
      z < footprint.maxZ + radius
    ) {
      return false;
    }
  }

  for (const prop of map.props) {
    const ext = Math.hypot(prop.sx, prop.sz) / 2;
    if (Math.hypot(x - prop.x, z - prop.z) < ext + radius) return false;
  }

  for (const spawn of [...map.spawnPoints, ...map.botSpawns]) {
    if (Math.hypot(x - spawn.x, z - spawn.z) < 3.2 + radius) return false;
  }

  for (const chest of map.chests) {
    if (Math.hypot(x - chest.x, z - chest.z) < 2.4 + radius) return false;
  }

  for (const spot of map.lootSpawns) {
    if (Math.hypot(x - spot.x, z - spot.z) < 2.2 + radius) return false;
  }

  // Unter einem Deck wuerde eine Krone durch die Bruecke wachsen
  for (const deck of map.decks) {
    for (const rect of deck.rects) {
      if (x > rect.minX - radius && x < rect.maxX + radius && z > rect.minZ - radius && z < rect.maxZ + radius) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Erzeugt Baeume, Felsen und Gras fuer eine Karte.
 *
 * Reihenfolge und Zufallsfolge sind fest: gleicher Seed = gleiche Vegetation.
 * Erst Baeume (sie brauchen den meisten Platz), dann Felsen, zuletzt Gras.
 */
export function generateFoliage(map: ArenaMap, terrain: TerrainGenerator): FoliageInstance[] {
  const random = new SeededRandom((map.seed ^ 0x5eedf011) >>> 0);
  const spacing = createOccupancy(map.halfSize, 2);
  const limit = map.halfSize - 6;

  // Dichte folgt der Flaeche: die 120-m-Karte ist der Bezugswert.
  const areaScale = (map.halfSize * map.halfSize) / (60 * 60);
  const wantedTrees = Math.max(FOLIAGE.trees, Math.round(FOLIAGE.trees * areaScale));
  const wantedPalms = Math.max(FOLIAGE.palms, Math.round(FOLIAGE.palms * areaScale));
  const wantedRocks = Math.max(FOLIAGE.rocks, Math.round(FOLIAGE.rocks * areaScale));
  const wantedGrass = Math.max(FOLIAGE.grass, Math.round(FOLIAGE.grass * areaScale * FOLIAGE.grassDensity));
  const wantedFlowers = Math.max(FOLIAGE.flowers, Math.round(FOLIAGE.flowers * areaScale));

  /**
   * Waldklumpen: Baeume stehen selten allein, sondern in Gruppen. Ein paar
   * Zentren pro Welt, 70 % aller Baeume wachsen in ihrer Naehe - der Rest
   * bleibt einzeln. Felsen und Gras werden weiter gestreut.
   */
  const clusters: { x: number; z: number }[] = [];
  for (let attempt = 0; attempt < 240 && clusters.length < 14; attempt += 1) {
    const x = random.range(-limit, limit);
    const z = random.range(-limit, limit);
    if (terrain.getSlopeAt(x, z) > FOLIAGE.treeSlope) continue;
    if (!isFreeSpot(map, x, z, 10)) continue;
    clusters.push({ x, z });
  }

  const foliage: FoliageInstance[] = [];
  let counter = 0;

  const spawn = (kind: FoliageKind, radius: number, slopeLimit: number): boolean => {
    let x = random.range(-limit, limit);
    let z = random.range(-limit, limit);

    // Baeume klumpen sich zu Waeldern
    if (kind === 'tree' && clusters.length > 0 && random.chance(0.7)) {
      const cluster = random.pick(clusters);
      const angle = random.range(0, Math.PI * 2);
      const distance = random.range(2, 26);
      x = cluster.x + Math.cos(angle) * distance;
      z = cluster.z + Math.sin(angle) * distance;
      if (Math.abs(x) > limit || Math.abs(z) > limit) return false;
    }

    if (terrain.getSlopeAt(x, z) > slopeLimit) return false;
    if (!isFreeSpot(map, x, z, radius)) return false;
    if (isOccupied(spacing, x, z, radius + 0.4)) return false;

    const ground = terrain.getHeightAt(x, z);
    // Palmen stehen nur am Strand: knapp ueber dem Wasser, nie im Gebirge.
    if (kind === 'palm' && (ground < 0.7 || ground > 4.2)) return false;
    counter += 1;
    const rotY = random.range(0, 360);

    if (kind === 'tree') {
      const width = random.range(0.55, 0.95);
      const height = random.range(4.2, 6.6);
      const trunkRadius = Math.round(0.31 * width * 100) / 100;

      foliage.push({
        id: `fol-tree-${counter}`,
        kind,
        x: Math.round(x * 100) / 100,
        y: Math.round(ground * 1000) / 1000,
        z: Math.round(z * 100) / 100,
        sx: Math.round(width * 100) / 100,
        sy: Math.round(height * 10) / 10,
        sz: Math.round(width * 100) / 100,
        rotY,
        collides: true,
        radius: trunkRadius,
        height: Math.round(height * 0.5 * 10) / 10,
      });
    } else if (kind === 'palm') {
      const width = random.range(0.42, 0.62);
      const height = random.range(5.2, 8.4);
      const trunkRadius = Math.round(0.26 * width * 100) / 100;

      foliage.push({
        id: `fol-palm-${counter}`,
        kind,
        x: Math.round(x * 100) / 100,
        y: Math.round(ground * 1000) / 1000,
        z: Math.round(z * 100) / 100,
        sx: Math.round(width * 100) / 100,
        sy: Math.round(height * 10) / 10,
        sz: Math.round(width * 100) / 100,
        rotY,
        collides: true,
        radius: trunkRadius,
        height: Math.round(height * 0.55 * 10) / 10,
      });
    } else if (kind === 'rock') {
      const width = random.range(0.9, 2.4);
      const height = random.range(0.7, 1.7);
      const depth = width * random.range(0.75, 1.15);
      const collides = width >= 1.1;

      foliage.push({
        id: `fol-rock-${counter}`,
        kind,
        x: Math.round(x * 100) / 100,
        y: Math.round(ground * 1000) / 1000,
        z: Math.round(z * 100) / 100,
        sx: Math.round(width * 100) / 100,
        sy: Math.round(height * 100) / 100,
        sz: Math.round(depth * 100) / 100,
        rotY,
        collides,
        radius: collides ? Math.round((Math.max(width, depth) / 2) * 100) / 100 : 0,
        height: collides ? Math.round(height * 0.72 * 100) / 100 : 0,
      });
    } else if (kind === 'flower') {
      const width = random.range(0.6, 1.1);
      const height = random.range(0.4, 0.75);
      const colors = [0xff5fa2, 0xffd93d, 0xff6b4a, 0x9b6bff, 0xffffff, 0x5ce1e6];

      foliage.push({
        id: `fol-flower-${counter}`,
        kind,
        x: Math.round(x * 100) / 100,
        y: Math.round(ground * 1000) / 1000,
        z: Math.round(z * 100) / 100,
        sx: Math.round(width * 100) / 100,
        sy: Math.round(height * 100) / 100,
        sz: Math.round(width * 100) / 100,
        rotY,
        collides: false,
        radius: 0,
        height: 0,
        color: colors[Math.floor(random.range(0, colors.length))] ?? 0xffffff,
      });
    } else {
      const width = random.range(0.5, 1.15);
      const height = random.range(0.35, 0.8);

      foliage.push({
        id: `fol-grass-${counter}`,
        kind,
        x: Math.round(x * 100) / 100,
        y: Math.round(ground * 1000) / 1000,
        z: Math.round(z * 100) / 100,
        sx: Math.round(width * 100) / 100,
        sy: Math.round(height * 100) / 100,
        sz: Math.round(width * 100) / 100,
        rotY,
        collides: false,
        radius: 0,
        height: 0,
      });
    }

    occupy(spacing, x, z);
    return true;
  };

  const fill = (kind: FoliageKind, wanted: number, radius: number, slopeLimit: number, attempts: number): void => {
    let placed = 0;
    for (let attempt = 0; attempt < attempts && placed < wanted; attempt += 1) {
      if (spawn(kind, radius, slopeLimit)) placed += 1;
    }
  };

  fill('tree', wantedTrees, 1.6, FOLIAGE.treeSlope, wantedTrees * 24);
  fill('palm', wantedPalms, 1.5, 0.55, wantedPalms * 42);
  fill('rock', wantedRocks, 1.4, FOLIAGE.rockSlope, wantedRocks * 26);
  fill('grass', wantedGrass, 0.3, FOLIAGE.grassSlope, wantedGrass * 16);
  // Blumen zuletzt: sie duerfen die Grasbueschel nicht verdraengen.
  fill('flower', wantedFlowers, 0.4, FOLIAGE.grassSlope, wantedFlowers * 20);

  // Feste Pflanzen der Plateau-Rasenflaechen: sie bringen ihre Standhoehe mit
  // und werden nicht noch einmal gegen das Gelaende geprueft.
  for (const plant of map.plants) {
    const collides =
      plant.kind === 'rock' ? Math.max(plant.sx, plant.sz) >= 1.1 : plant.kind === 'palm';
    foliage.push({
      id: plant.id,
      kind: plant.kind,
      x: plant.x,
      y: plant.y,
      z: plant.z,
      sx: plant.sx,
      sy: plant.sy,
      sz: plant.sz,
      rotY: plant.rotY,
      collides,
      radius: collides ? (plant.kind === 'palm' ? plant.sx * 0.32 : Math.max(plant.sx, plant.sz) / 2) : 0,
      height: collides ? (plant.kind === 'palm' ? plant.sy * 0.55 : plant.sy * 0.72) : 0,
      ...(plant.color === undefined ? {} : { color: plant.color }),
    });
  }

  return foliage;
}

/**
 * Stamm- und Fels-Collider in eine Rapier-Welt haengen.
 *
 * Wird von Server und Client mit derselben Liste aufgerufen - ein Baum ist
 * damit auf beiden Seiten an derselben Stelle fest.
 */
export function addFoliageColliders(physics: PhysicsWorld, foliage: readonly FoliageInstance[]): number {
  let count = 0;

  for (const item of foliage) {
    if (!item.collides) continue;

    if (item.kind === 'tree' || item.kind === 'palm') {
      physics.addCylinder({
        x: item.x,
        y: item.y + item.height,
        z: item.z,
        radius: item.radius,
        halfHeight: item.height,
        kind: 'arena',
        ownerId: item.id,
      });
    } else {
      physics.addBox({
        x: item.x,
        y: item.y + item.height,
        z: item.z,
        halfX: item.sx / 2,
        halfY: item.height,
        halfZ: item.sz / 2,
        rotationYDeg: item.rotY,
        kind: 'arena',
        ownerId: item.id,
      });
    }

    count += 1;
  }

  return count;
}

/** Blockade-Radius fuer die Bot-Navigation (Stamm/Fels plus Spielerbreite). */
export function foliageBlockRadius(item: FoliageInstance): number {
  if (!item.collides) return 0;
  return item.radius + PLAYER.radius + 0.15;
}

/** Grobe Pruefung, ob an dieser Stelle eine Kante als Fels gilt. */
export function isCliffTerrain(terrain: TerrainGenerator, x: number, z: number): boolean {
  return terrain.getSlopeAt(x, z) > TERRAIN.cliffSlope;
}
