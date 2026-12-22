/**
 * TreehouseLayout - Platzierung und Geometrie des Baumhaus-Dorfs.
 *
 * Reine Rechnung, ohne Karte und ohne Physik: Bauplatz suchen, 3-4 Baumhaeuser
 * im Kreis setzen, die Aufstiegs-Rampe legen und die Haengebruecken Planke fuer
 * Planke aufhaengen. `TreehouseVillage.ts` schreibt das Ergebnis in den
 * Kartenentwurf (Nav-Decks, Truhen, Baeume, Landmarke).
 *
 * Alles ist deterministisch aus dem Seed: gleicher Seed = dieselben Haeuser,
 * dieselben Planken, dieselben Koordinaten auf Server und Client.
 */

import { OPEN_WORLD } from '../config/GameConfig';
import { SeededRandom } from '../map/MapGenerator';
import { round } from '../map/MapTemplates';
import type { TerrainGenerator } from '../terrain/TerrainGenerator';

import {
  TREEHOUSE,
  type TreehouseBridge,
  type TreehousePlank,
  type TreehouseRamp,
  type TreehouseSite,
} from './TreehouseVillage';

const DEG = Math.PI / 180;

/** Bauplatz des Dorfes (Gelaendehoehe in der Mitte). */
export interface VillageSite {
  readonly x: number;
  readonly z: number;
  readonly y: number;
}

const LABELS = ['Baumhaus Nord', 'Baumhaus Ost', 'Baumhaus Sued', 'Baumhaus West'] as const;

// --- Bauplatz -------------------------------------------------------------

/** Ist der Ring um den Bauplatz trocken? (kein See unter den Baumhaeusern) */
function dryRing(terrain: TerrainGenerator, x: number, z: number, radius: number): boolean {
  for (let step = 0; step < 8; step += 1) {
    const angle = (step / 8) * Math.PI * 2;
    const height = terrain.getHeightAt(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius);
    if (height < 1.5) return false;
  }
  return true;
}

/**
 * Sucht den Bauplatz: trocken, flach, im Huegelguertel und weit weg von allem,
 * was schon steht. Die Kandidaten werden mit einem Seed-Zuschlag bewertet -
 * gleicher Seed, gleicher Huegel.
 */
export function pickVillageSite(
  terrain: TerrainGenerator,
  random: SeededRandom,
  exclude: readonly { readonly x: number; readonly z: number; readonly r: number }[]
): VillageSite {
  const limit = terrain.halfSize - 80;
  let best: { x: number; z: number; y: number; score: number } | null = null;

  for (let x = -limit; x <= limit; x += 12) {
    for (let z = -limit; z <= limit; z += 12) {
      const y = terrain.getHeightAt(x, z);
      if (y < 4 || y > OPEN_WORLD.hillHeight + 6) continue;
      const slope = terrain.getSlopeAt(x, z);
      if (slope > 0.36) continue;
      if (exclude.some((area) => Math.hypot(x - area.x, z - area.z) < area.r + 34)) continue;
      if (!dryRing(terrain, x, z, 34)) continue;

      const score = y * 0.5 - slope * 8 + random.range(0, 1.4);
      if (!best || score > best.score) best = { x, z, y, score };
    }
  }

  if (best) return { x: best.x, z: best.z, y: round(best.y, 2) };

  // Notfall: irgendein trockener Fleck abseits der Ausschluesse.
  for (let x = -limit; x <= limit; x += 18) {
    for (let z = -limit; z <= limit; z += 18) {
      const y = terrain.getHeightAt(x, z);
      if (y < 2.5) continue;
      if (exclude.some((area) => Math.hypot(x - area.x, z - area.z) < area.r + 20)) continue;
      return { x, z, y: round(y, 2) };
    }
  }

  return { x: 0, z: 120, y: round(Math.max(2, terrain.getHeightAt(0, 120)), 2) };
}

// --- Baumhaeuser ----------------------------------------------------------

function makeSite(
  index: number,
  x: number,
  z: number,
  groundY: number,
  deckHeight: number,
  baseY: number,
  rotY: number
): TreehouseSite {
  const height = round(deckHeight, 1);
  return {
    id: `treehouse-${index + 1}`,
    index,
    label: LABELS[index % LABELS.length]!,
    x: round(x, 1),
    z: round(z, 1),
    groundY: round(groundY, 2),
    height,
    // Die Veranda haengt am Dorfboden, nicht am eigenen Boden: so bleiben die
    // Bruecken zwischen den Haeusern flach und leicht durchhaengend, waehrend
    // ein Stamm im Hang einfach laenger wird.
    deckY: round(baseY + height, 2),
    deckRadius: TREEHOUSE.deckRadius,
    cabinHalf: TREEHOUSE.cabinHalf,
    cabinHeight: TREEHOUSE.cabinHeight,
    roofRise: TREEHOUSE.roofRise,
    trunkRadius: TREEHOUSE.trunkRadius,
    rotY,
    chestId: `chest-treehouse-${index + 1}`,
  };
}

function tryLayout(
  count: number,
  center: VillageSite,
  terrain: TerrainGenerator,
  random: SeededRandom
): TreehouseSite[] | null {
  const base = random.range(0, Math.PI * 2);
  const distance = random.range(TREEHOUSE.minSpacing, TREEHOUSE.maxSpacing);
  const sites: TreehouseSite[] = [];

  for (let index = 0; index < count; index += 1) {
    const angle = base + (index / count) * Math.PI * 2 + random.range(-0.12, 0.12);
    const x = center.x + Math.cos(angle) * distance;
    const z = center.z + Math.sin(angle) * distance;
    const groundY = terrain.getHeightAt(x, z);

    if (groundY < 1.5) return null;
    if (terrain.getSlopeAt(x, z) > 0.85) return null;
    if (Math.abs(x) > terrain.halfSize - 26 || Math.abs(z) > terrain.halfSize - 26) return null;
    if (sites.some((other) => Math.hypot(other.x - x, other.z - z) < TREEHOUSE.deckRadius * 2 + 2.5)) {
      return null;
    }

    const rotY = Math.round(Math.atan2(center.x - x, center.z - z) / DEG);
    const height = random.range(TREEHOUSE.minDeckHeight, TREEHOUSE.maxDeckHeight);
    sites.push(makeSite(index, x, z, groundY, height, center.y, rotY));
  }

  return sites;
}

/** Letzte Reserve: engere Kreisbahn, ohne Steilheits-Pruefung. */
function fallbackLayout(center: VillageSite, terrain: TerrainGenerator): TreehouseSite[] {
  const count = TREEHOUSE.minCount;
  const sites: TreehouseSite[] = [];

  for (let index = 0; index < count; index += 1) {
    const angle = (index / count) * Math.PI * 2 + 0.4;
    const x = center.x + Math.cos(angle) * TREEHOUSE.minSpacing;
    const z = center.z + Math.sin(angle) * TREEHOUSE.minSpacing;
    const groundY = Math.max(1.6, terrain.getHeightAt(x, z));
    const rotY = Math.round(Math.atan2(center.x - x, center.z - z) / DEG);
    sites.push(makeSite(index, x, z, groundY, TREEHOUSE.minDeckHeight + index, center.y, rotY));
  }

  return sites;
}

/**
 * Setzt die Baumhaeuser im Kreis um den Bauplatz.
 *
 * Erst vier versuchen, dann drei; jeder Versuch prueft Boden, Steilheit und
 * den Abstand der Haueser zueinander. So steht kein Baumhaus im Wasser oder
 * in einer Klippe.
 */
export function layoutTreehouses(
  center: VillageSite,
  terrain: TerrainGenerator,
  random: SeededRandom
): TreehouseSite[] {
  for (const count of [TREEHOUSE.maxCount, TREEHOUSE.minCount]) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const sites = tryLayout(count, center, terrain, random);
      if (sites) return sites;
    }
  }

  return fallbackLayout(center, terrain);
}

/**
 * Rampe vom Boden zur Veranda des ersten Baumhauses.
 *
 * Der Fuss liegt so weit draussen, dass die Steigung bei `rampAngle` bleibt;
 * weil das Gelaende dort anders liegt als am Stamm, wird die Distanz mit der
 * echten Fusshoehe nachgerechnet.
 */
export function planRamp(
  site: TreehouseSite,
  center: VillageSite,
  terrain: TerrainGenerator
): TreehouseRamp {
  const dx = site.x - center.x;
  const dz = site.z - center.z;
  const length = Math.hypot(dx, dz) || 1;
  const dirX = dx / length;
  const dirZ = dz / length;
  const slope = Math.tan(TREEHOUSE.rampAngle * DEG);

  let run = site.height / slope;
  let footY = site.groundY;

  for (let step = 0; step < 4; step += 1) {
    const fx = site.x + dirX * (TREEHOUSE.deckRadius + run);
    const fz = site.z + dirZ * (TREEHOUSE.deckRadius + run);
    footY = terrain.getHeightAt(fx, fz);
    run = Math.max(6, (site.deckY - footY) / slope);
  }

  const footX = site.x + dirX * (TREEHOUSE.deckRadius + run);
  const footZ = site.z + dirZ * (TREEHOUSE.deckRadius + run);

  return {
    from: { x: round(footX, 1), y: round(footY + 0.05, 2), z: round(footZ, 1) },
    to: {
      // Genau an der Aussenkante der Veranda: die Rampe endet buendig auf dem
      // Verandaboden. Ein Ende darunter liesse die Deckkante als Wand stehen,
      // ein Ende darueber waere ein Sprung.
      x: round(site.x + dirX * (TREEHOUSE.deckRadius + 0.05), 1),
      y: site.deckY,
      z: round(site.z + dirZ * (TREEHOUSE.deckRadius + 0.05), 1),
    },
    width: TREEHOUSE.rampWidth,
  };
}

// --- Bruecken -------------------------------------------------------------

/**
 * Eine Haengebruecke zwischen zwei Veranden.
 *
 * Die Planken haengen auf einer Sinuskurve: an beiden Enden auf Verandahoehe,
 * in der Mitte `sag` tiefer. Jede Planke bekommt ihre eigene Neigung, damit
 * die Laufbahn der Kurve folgt statt in Stufen zu springen.
 */
export function buildBridge(
  index: number,
  a: TreehouseSite,
  b: TreehouseSite
): TreehouseBridge | null {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const distance = Math.hypot(dx, dz);
  if (distance < TREEHOUSE.deckRadius * 2 + 2) return null;

  const dirX = dx / distance;
  const dirZ = dz / distance;
  const from = {
    x: a.x + dirX * TREEHOUSE.deckRadius * 0.95,
    y: a.deckY,
    z: a.z + dirZ * TREEHOUSE.deckRadius * 0.95,
  };
  const to = {
    x: b.x - dirX * TREEHOUSE.deckRadius * 0.95,
    y: b.deckY,
    z: b.z - dirZ * TREEHOUSE.deckRadius * 0.95,
  };

  const span = Math.hypot(to.x - from.x, to.z - from.z) || 1;
  const count = Math.max(6, Math.round(span / TREEHOUSE.plankSpacing));
  const rise = to.y - from.y;
  const yaw = Math.atan2(to.x - from.x, to.z - from.z) / DEG;
  const bridgeId = `th-bridge-${index + 1}`;
  const planks: TreehousePlank[] = [];

  for (let step = 0; step < count; step += 1) {
    const t = (step + 0.5) / count;
    const y = from.y + rise * t - TREEHOUSE.sag * Math.sin(Math.PI * t);
    // Steigung der Kurve an dieser Stelle (Ableitung nach dem Weg)
    const dy = rise - TREEHOUSE.sag * Math.PI * Math.cos(Math.PI * t);
    const tilt = -Math.atan2(dy, span) / DEG;

    planks.push({
      id: `${bridgeId}-plank-${step + 1}`,
      bridgeId,
      index: step,
      x: round(from.x + (to.x - from.x) * t, 2),
      y: round(y, 2),
      z: round(from.z + (to.z - from.z) * t, 2),
      halfWidth: TREEHOUSE.bridgeWidth / 2,
      halfLength: TREEHOUSE.plankLength / 2,
      halfThick: TREEHOUSE.plankThickness / 2,
      rotX: round(tilt, 2),
      rotY: round(yaw, 1),
    });
  }

  return {
    id: bridgeId,
    fromId: a.id,
    toId: b.id,
    from,
    to,
    length: round(span, 2),
    sag: TREEHOUSE.sag,
    planks,
  };
}
