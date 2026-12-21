/**
 * WorldGenerator - modulare, seed-basierte offene Welt (480 x 480 m).
 *
 * Ein `worldSeed` (uint32) beschreibt die **komplette** Welt: Hoehen, Seen,
 * Berge, die vier Festungen, Startpunkte und Sprungpads. Server (Rapier) und
 * Client (Three.js) rufen dieselbe Funktion auf - die statischen Collider
 * koennen dadurch nicht auseinander laufen.
 *
 * Aufbau in Schichten:
 *
 * 1. **Landschaft** (`sampleOpenHeight`) - Multi-Oktaven-Noise:
 *    - Senken unter y = 0 sind Seen (bis -14 m),
 *    - sanfte gruene Huegel bis 16 m,
 *    - Fels und Schnee darueber bis 58 m (Ridged-Noise fuer echte Grate).
 * 2. **Bauplaetze** - vier Festungen bekommen ein eingeebnetes Plateau. Die
 *    Hoehe des Plateaus kommt aus dem Gelaende, damit eine Bergfestung nicht
 *    auf einem 40 m hohen Sockel steht.
 * 3. **Bauwerke** (`buildFortress`) - Mauern, Ecktuerme, Tor, Wehrgang,
 *    Bruecken, Rampen, Bergfried mit zwei Terrassen und mehrere goldene Truhen.
 * 4. **Startpunkte, Deckung, Sprungpads** - deterministisch aus dem Seed.
 *
 * Die Welt ist eine `ArenaMap` (dieselbe Datenform wie die 120-m-Werkzeugkarte),
 * damit Welt-Renderer, Minimap, Loot, Physik und Bau-System unveraendert damit
 * arbeiten.
 */

import { OPEN_WORLD, WORLD, type SpawnPoint } from '../config/GameConfig';
import type { ArenaMap, MapPropKind } from '../map/MapTemplates';
import { MapDraft, round } from '../map/MapTemplates';
import { hashSeed, normalizeSeed, SeededRandom } from '../map/MapGenerator';
import { TerrainGenerator } from '../terrain/TerrainGenerator';
import { buildJumpPads, type JumpPad } from '../movement/JumpPads';
import {
  buildTropicalPlateau,
  plateauSpawnPoints,
  type TropicalPlateau,
} from '../map/ArenaLayout';
import {
  buildRockArch,
  findMainLakeCenter,
  pickRockArchSite,
  type RockArch,
} from './Landmarks';
import { generateBarrels, type BarrelSpawn } from './Barrels';
import { clamp01, fbm, ridgedNoise, smoothRange } from './Noise';

// --- Landschaft -----------------------------------------------------------

/** Wellenlaengen der drei Rauschfelder in Metern (gross -> klein). */
const CONTINENT_SCALE = 1 / 300;
const DETAIL_SCALE = 1 / 88;
const RIDGE_SCALE = 1 / 120;
const RANGE_SCALE = 1 / 360;

/** Anteil der Flaeche, der als See unter dem Wasserspiegel liegt. */
const SHORE = 0.52;

/**
 * Hoehe der offenen Welt an einer Stelle (Meter, y = 0 ist der Wasserspiegel).
 *
 * - **See**: unter der Kuestenlinie faellt das Gelaende quadratisch auf
 *   `lakeDepth` - ein weiches Becken, keine Badewanne mit Kante.
 * - **Huegel**: 0 bis 16 m, mit feiner Variation.
 * - **Gebirge**: erst ab der mittleren Landhoehe, dann aber mit Graten
 *   (Ridged-Noise) bis 58 m. Zwei Masken verhindern, dass jede Kuppe ein
 *   Achttausender wird.
 */
export function sampleOpenHeight(seed: number, x: number, z: number): number {
  const s = seed >>> 0;

  const continent = fbm(s, x * CONTINENT_SCALE, z * CONTINENT_SCALE, 5);
  const detail = fbm(s ^ 0x51ed270b, x * DETAIL_SCALE, z * DETAIL_SCALE, 4);
  // Verstaerkung: gefiltertes Value-Noise bleibt sonst dicht um 0 und es
  // entstehen weder Seen noch Gebirge, sondern eine leicht wellige Wiese.
  const base = continent * 2.15 + detail * 0.5;
  const t = clamp01((base + 1) / 2);

  // --- See ---
  if (t < SHORE) {
    const depth = (SHORE - t) / SHORE;
    const eased = depth * depth;
    return OPEN_WORLD.lakeDepth * eased + detail * 0.55;
  }

  // --- Land ---
  const land = (t - SHORE) / (1 - SHORE);

  const hills =
    smoothRange(land, 0, 0.45) *
    OPEN_WORLD.hillHeight *
    (0.72 + 0.28 * (detail * 0.5 + 0.5));

  // Gebirge nur in "Ruecken": eine grosse Maske plus eine zweite, grobere,
  // damit nicht jeder Huegel einen Gipfel bekommt.
  const rangeMask = smoothRange(fbm(s ^ 0x2f9a71c3, x * RANGE_SCALE, z * RANGE_SCALE, 3), 0.05, 0.45);
  const mountainMask = smoothRange(land, 0.62, 1.0) * rangeMask;
  const ridge = Math.pow(ridgedNoise(s ^ 0x77aa13d5, x * RIDGE_SCALE, z * RIDGE_SCALE, 5), 0.62);
  const mountains =
    mountainMask * (OPEN_WORLD.hillHeight * 0.6 + ridge * (OPEN_WORLD.mountainHeight - OPEN_WORLD.hillHeight * 0.6));

  return hills + mountains;
}

// --- Hohes Gras -----------------------------------------------------------

/** Eine zusammenhaengende Flaeche hohen Grases (Kreis in der XZ-Ebene). */
export interface TallGrassZone {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/**
 * Kennzahlen des hohen Grases.
 *
 * Das Gras ist nicht nur Optik: `TallGrassField.contains()` beantwortet auf
 * Server und Client dieselbe Frage ("steht die Figur in hohem Gras?") aus
 * demselben Seed. Deshalb liegen die Werte hier in `shared/`.
 */
export const TALL_GRASS = {
  /** Hoehe eines Bueschels in Metern - hüfthoch (1,25 m) */
  height: 1.25,
  /** Nur zwischen diesen Gelaendehoehen waechst hohes Gras */
  minGroundHeight: 1.2,
  maxGroundHeight: OPEN_WORLD.hillHeight + 1,
  /** Steilere Haenge bleiben kahl (tan der Steigung) */
  maxSlope: 0.85,
  /** Hoechstzahl zusammenhaengender Zonen */
  maxZones: 64,
  minRadius: 8,
  maxRadius: 17,
  /** Abstand zwischen zwei Zonen (m), damit sie nicht zu einem Feld verschmelzen */
  spacing: 4,
  /** Die Zonenkante atmet mit dem Rauschen um +-7 % */
  edgeWobble: 0.07,
  /** Bueschel je Quadratmeter - der Client streut danach */
  tuftsPerSquareMeter: 0.5,
  /** Entdeckungsreichweite von Bots auf eine getarnte Figur (m) */
  sightRange: 4,
  /** Nach einem Schuss so lange nicht getarnt (ms) */
  concealDelayMs: 2000,
  /** Mindestabstand zur Plateau-Arena (m) */
  arenaClearance: 66,
} as const;

/**
 * Steigung des Gelaendes an einer Stelle, aus zwei Proben je Achse.
 * Bewusst ohne `TerrainGenerator`: die Zonen haengen nur vom Seed ab, damit
 * Server und Client sie auch ohne fertige Hoehenkarte gleich berechnen.
 */
function openWorldSlope(seed: number, x: number, z: number): number {
  const step = 2.5;
  const center = sampleOpenHeight(seed, x, z);
  const dx = Math.abs(sampleOpenHeight(seed, x + step, z) - center);
  const dz = Math.abs(sampleOpenHeight(seed, x, z + step) - center);
  return Math.max(dx, dz) / step;
}

/** Wiese? Nicht unter Wasser, nicht im Fels, nicht zu steil. */
function isMeadow(seed: number, x: number, z: number): boolean {
  const height = sampleOpenHeight(seed, x, z);
  if (height < TALL_GRASS.minGroundHeight) return false;
  if (height > TALL_GRASS.maxGroundHeight) return false;
  return openWorldSlope(seed, x, z) <= TALL_GRASS.maxSlope;
}

/**
 * Sucht zusammenhaengende Grasflaechen auf den gruenen Huegeln.
 *
 * Rein deterministisch aus dem Seed: gleicher Seed = dieselben Zonen. Die
 * Flaechen meiden Wasser, Fels, steile Haenge, die Plateau-Arena und alles,
 * was der Aufrufer als gesperrt uebergibt (Festungen, Felsbogen).
 */
export function generateTallGrassZones(
  seed: number,
  exclude: readonly { readonly x: number; readonly z: number; readonly r: number }[] = []
): TallGrassZone[] {
  const random = new SeededRandom(hashSeed(seed, 7331));
  const limit = WORLD.halfSize - 18;
  const blocked = [{ x: 0, z: 0, r: TALL_GRASS.arenaClearance }, ...exclude];
  const zones: TallGrassZone[] = [];

  for (let attempt = 0; attempt < 1600 && zones.length < TALL_GRASS.maxZones; attempt += 1) {
    const x = round(random.range(-limit, limit), 1);
    const z = round(random.range(-limit, limit), 1);
    const radius = round(random.range(TALL_GRASS.minRadius, TALL_GRASS.maxRadius), 1);

    if (!isMeadow(seed, x, z)) continue;
    if (blocked.some((area) => Math.hypot(area.x - x, area.z - z) < area.r + radius)) continue;
    if (
      zones.some(
        (zone) => Math.hypot(zone.x - x, zone.z - z) < zone.radius + radius + TALL_GRASS.spacing
      )
    ) {
      continue;
    }

    zones.push({ x, z, radius });
  }

  return zones;
}

/**
 * Die hohen Grasflaechen einer Welt.
 *
 * Eine Zone ist ein Kreis mit leicht ausgefranster Kante - die Wobble kommt
 * aus demselben Value-Noise wie die Landschaft, deshalb ist die Grenze auf
 * Server und Client identisch und wirkt trotzdem nicht wie ein Zirkel.
 */
export class TallGrassField {
  constructor(
    public readonly zones: readonly TallGrassZone[],
    private readonly seed: number
  ) {}

  /** Steht diese Position in hohem Gras? */
  public contains(x: number, z: number): boolean {
    for (const zone of this.zones) {
      const dx = x - zone.x;
      const dz = z - zone.z;
      if (dx * dx + dz * dz > zone.radius * zone.radius * 1.21) continue;

      // Kante: 0.93 .. 1.07 des Radius
      const wobble = (fbm(this.seed ^ 0x1a5f3, x * 0.28, z * 0.28, 2) * 0.5 + 0.5) * 2 - 1;
      const edge = zone.radius * (1 + wobble * TALL_GRASS.edgeWobble);
      if (dx * dx + dz * dz > edge * edge) continue;

      // Auch innerhalb der Zone gilt: kein Gras im Wasser, keins am Fels.
      // So tarnt sich niemand in einer Pfuetze am Zonenrand.
      if (isMeadow(this.seed, x, z)) return true;
    }

    return false;
  }
}

/** Die Grasflaechen der zuletzt generierten Welt. */
let activeTallGrass: TallGrassField | null = null;

/**
 * Steht diese Position in hohem Gras?
 *
 * Gemeinsame Abfrage fuer Server (Tarnung, Bot-Sicht) und Client. Die Antwort
 * kommt aus dem `worldSeed`: `generateOpenWorld()` setzt die aktiven Flaechen,
 * deshalb liefern beide Seiten fuer dieselbe Welt dieselbe Antwort.
 */
export function isInTallGrass(x: number, z: number): boolean {
  return activeTallGrass?.contains(x, z) ?? false;
}

/** Grasflaechen der aktiven Welt (der Client streut daraus seine Bueschel). */
export function activeTallGrassZones(): readonly TallGrassZone[] {
  return activeTallGrass?.zones ?? [];
}

/**
 * Getarnt = im hohen Gras und seit `concealDelayMs` kein Schuss.
 *
 * `lastShotAt === 0` heisst "noch nie geschossen" und ist damit getarnt.
 */
export function isConcealed(inTallGrass: boolean, now: number, lastShotAt: number): boolean {
  if (!inTallGrass) return false;
  return now - lastShotAt >= TALL_GRASS.concealDelayMs;
}

// --- Bauplaetze -----------------------------------------------------------

export interface WorldSite {
  readonly index: number;
  readonly name: string;
  readonly x: number;
  readonly z: number;
  /** Eingeebnete Standhoehe des Plateaus */
  readonly y: number;
}

const SITE_NAMES = [
  'Nordost-Bastion',
  'Suedost-Bastion',
  'Suedwest-Bastion',
  'Nordwest-Bastion',
] as const;

interface SiteCandidate {
  x: number;
  z: number;
  height: number;
  score: number;
}

/**
 * Sucht in einem Umkreis den flachsten Bauplatz und gibt seine mittlere Hoehe
 * zurueck. So steht eine Festung auf einem Plateau statt an einer Steilwand,
 * und die Hoehe kommt aus dem Gelaende - kein 40-m-Sockel, kein Loch.
 */
function pickSite(
  seed: number,
  index: number,
  target: { x: number; z: number },
  heightAt: (x: number, z: number) => number,
  halfSize: number
): WorldSite {
  const random = new SeededRandom(hashSeed(seed, 900 + index));
  let best: SiteCandidate | null = null;

  const limit = halfSize - 70;

  for (let attempt = 0; attempt < 26; attempt += 1) {
    const angle = random.range(0, Math.PI * 2);
    const distance = random.range(0, 30);
    const x = clampTo(target.x + Math.cos(angle) * distance, -limit, limit);
    const z = clampTo(target.z + Math.sin(angle) * distance, -limit, limit);

    // Neun Proben ueber die spatere Plateaugroesse: wie uneben ist es hier?
    let min = Infinity;
    let max = -Infinity;
    for (let sample = 0; sample < 9; sample += 1) {
      const offsetAngle = (sample / 9) * Math.PI * 2;
      const radius = sample === 0 ? 0 : 26;
      const h = heightAt(x + Math.cos(offsetAngle) * radius, z + Math.sin(offsetAngle) * radius);
      if (h < min) min = h;
      if (h > max) max = h;
    }

    const center = (min + max) / 2;
    const spread = max - min;
    // Zu tief ist ein See, zu hoch ein Gipfel - beides taugt nicht als Bauplatz.
    const waterPenalty = center < 4 ? (4 - center) * 4 : 0;
    const peakPenalty = center > 34 ? (center - 34) * 2 : 0;

    const score = spread + waterPenalty + peakPenalty;
    if (!best || score < best.score) best = { x, z, height: center, score };
  }

  const site = best ?? { x: target.x, z: target.z, height: 6, score: 0 };

  return {
    index,
    name: SITE_NAMES[index % SITE_NAMES.length]!,
    x: round(site.x, 1),
    z: round(site.z, 1),
    y: round(clampTo(site.height, 2.5, 36), 2),
  };
}

function clampTo(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

// --- Festung --------------------------------------------------------------

/** Masse einer Festung (relativ zum Plateau). */
const FORTRESS = {
  /** Halbe Kantenlaenge der Mauer */
  half: 28,
  /** Mauerhoehe */
  wallHeight: 11,
  /** Halbe Mauerstaerke */
  wallThickness: 1.5,
  /** Halbe Kantenlaenge eines Eckturms */
  towerHalf: 4.2,
  /** Turmhoehe - ueber den Wehrgang (11 m) kommt man mit einer Rampe */
  towerHeight: 16,
  /** Halbe Breite der Toroeffnung */
  gateHalf: 5,
  /** Bergfried: untere Terrasse (halbe Kantenlaenge, Hoehe) */
  keepHalf: 14,
  keepHeight: 8,
  /** Bergfried: obere Terrasse */
  summitHalf: 8,
  summitHeight: 16,
} as const;

/**
 * Eine Festung: Mauern, vier Ecktuerme, Tor mit Torhaus, Wehrgang, Bergfried
 * mit zwei Terrassen, zwei Bruecken, Rampen und vier goldene Truhen.
 *
 * Alles steht auf dem eingeebneten Plateau (`site.y`) - die Boxen tragen
 * absolute Hoehen, weil Physik und Rendering dieselbe Liste lesen.
 */
function buildFortress(
  draft: MapDraft,
  site: WorldSite,
  siteRandom: SeededRandom
): void {
  const base = site.y;
  const { half: R, wallHeight: WH, wallThickness: WT, towerHalf: TH, towerHeight: THH } = FORTRESS;
  const gap = FORTRESS.gateHalf;
  const prefix = `f${site.index + 1}`;

  const box = (
    id: string,
    surface: 'concrete' | 'metal' | 'wood' | 'gold',
    role: 'solid' | 'ramp' | 'decor',
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number
  ): void => {
    draft.box(`${prefix}-${id}`, surface, role, [site.x + x, y, site.z + z], [hx, hy, hz]);
  };

  const deck = (height: number, minX: number, maxX: number, minZ: number, maxZ: number): void => {
    draft.deck(height, {
      minX: site.x + minX,
      maxX: site.x + maxX,
      minZ: site.z + minZ,
      maxZ: site.z + maxZ,
    });
  };

  // --- Mauern ------------------------------------------------------------
  // Nord, Ost und West sind durchgehend; die Suedmauer hat das Tor.
  box('wall-n', 'concrete', 'solid', 0, base + WH / 2, R, R + WT, WH / 2, WT);
  box('wall-e', 'concrete', 'solid', R, base + WH / 2, 0, WT, WH / 2, R + WT);
  box('wall-w', 'concrete', 'solid', -R, base + WH / 2, 0, WT, WH / 2, R + WT);

  const segment = (R + WT - gap) / 2;
  const segmentX = (R + WT + gap) / 2;
  box('wall-s-e', 'concrete', 'solid', segmentX, base + WH / 2, -R, segment, WH / 2, WT);
  box('wall-s-w', 'concrete', 'solid', -segmentX, base + WH / 2, -R, segment, WH / 2, WT);

  // Wehrgang auf der Mauerkrone
  deck(base + WH, -R - WT, R + WT, R - WT, R + WT);
  deck(base + WH, R - WT, R + WT, -R - WT, R + WT);
  deck(base + WH, -R - WT, -R + WT, -R - WT, R + WT);
  deck(base + WH, -R - WT, -gap, -R - WT, -R + WT);
  deck(base + WH, gap, R + WT, -R - WT, -R + WT);

  // Brustwehr an der Aussenseite (Zierrat, kein Hindernis)
  box('parapet-n', 'concrete', 'decor', 0, base + WH + 0.55, R + WT - 0.35, R + WT, 0.55, 0.35);
  box('parapet-e', 'concrete', 'decor', R + WT - 0.35, base + WH + 0.55, 0, 0.35, 0.55, R + WT);
  box('parapet-w', 'concrete', 'decor', -R - WT + 0.35, base + WH + 0.55, 0, 0.35, 0.55, R + WT);

  // --- Tor ---------------------------------------------------------------
  // Torhaus-Tuerme, Torsturz (begehbar, schliesst den Wehrgang) und Schwelle
  for (const side of [-1, 1] as const) {
    box(`gate-tower-${side}`, 'concrete', 'solid', side * (gap + 2.6), base + 7, -R, 2.6, 7, 2.6);
    deck(base + 14, side * (gap + 2.6) - 2.6, side * (gap + 2.6) + 2.6, -R - 2.6, -R + 2.6);
    box(`gate-tower-cap-${side}`, 'gold', 'decor', side * (gap + 2.6), base + 14.2, -R, 2.7, 0.2, 2.7);
  }
  box('gate-lintel', 'concrete', 'solid', 0, base + 9.5, -R, gap, 1.5, WT);
  deck(base + WH, -gap, gap, -R - WT, -R + WT);
  box('gate-arch', 'gold', 'decor', 0, base + 7.4, -R, gap, 0.25, WT + 0.12);

  // --- Ecktuerme ---------------------------------------------------------
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      box(`tower-${sx}${sz}`, 'concrete', 'solid', sx * (R - 2), base + THH / 2, sz * (R - 2), TH, THH / 2, TH);
      deck(
        base + THH,
        sx * (R - 2) - TH,
        sx * (R - 2) + TH,
        sz * (R - 2) - TH,
        sz * (R - 2) + TH
      );
      // Turmkrone: vier niedrige Brustwehren, in der Mitte bleibt es offen
      box(`tower-cap-${sx}${sz}-n`, 'concrete', 'decor', sx * (R - 2), base + THH + 0.5, sz * (R - 2) + TH - 0.2, TH, 0.5, 0.2);
      box(`tower-cap-${sx}${sz}-s`, 'concrete', 'decor', sx * (R - 2), base + THH + 0.5, sz * (R - 2) - TH + 0.2, TH, 0.5, 0.2);
    }
  }

  // --- Rampen ------------------------------------------------------------
  // Zwei Rampen vom Hof auf den Wehrgang (34 Grad). Sie laufen an der Mauer
  // entlang und enden genau auf der Krone, nicht daneben in der Luft.
  draft.ramp(
    `${prefix}-ramp-wall-w`,
    'concrete',
    { x: site.x - 24, y: base, z: site.z + 2 },
    { x: site.x - 27.5, y: base + WH, z: site.z - 14 },
    3.2
  );
  draft.ramp(
    `${prefix}-ramp-wall-e`,
    'concrete',
    { x: site.x + 24, y: base, z: site.z - 2 },
    { x: site.x + 27.5, y: base + WH, z: site.z + 14 },
    3.2
  );

  // Zwei Turmrampen vom Wehrgang auf die Turmkrone (29 Grad). Die Oberkante
  // endet an der Deckkante des Turms - ein Schritt, kein Sprung.
  draft.ramp(
    `${prefix}-ramp-tower-nw`,
    'metal',
    { x: site.x - R, y: base + WH, z: site.z + 12.8 },
    { x: site.x - R, y: base + THH, z: site.z + 21.8 },
    3
  );
  draft.ramp(
    `${prefix}-ramp-tower-se`,
    'metal',
    { x: site.x + R, y: base + WH, z: site.z - 12.8 },
    { x: site.x + R, y: base + THH, z: site.z - 21.8 },
    3
  );

  // --- Bergfried ---------------------------------------------------------
  const KH = FORTRESS.keepHalf;
  const KHH = FORTRESS.keepHeight;
  const SH = FORTRESS.summitHalf;
  const SHH = FORTRESS.summitHeight;

  box('keep-1', 'concrete', 'solid', 0, base + KHH / 2, 0, KH, KHH / 2, KH);
  deck(base + KHH, -KH, KH, -KH, KH);
  box('keep-2', 'concrete', 'solid', 0, base + (KHH + SHH) / 2, 0, SH, (SHH - KHH) / 2, SH);
  deck(base + SHH, -SH, SH, -SH, SH);

  // Goldkanten an beiden Terrassen - der Bergfried ist von weitem zu sehen
  box('keep-trim-1', 'gold', 'decor', 0, base + KHH + 0.12, 0, KH + 0.1, 0.12, KH + 0.1);
  box('keep-trim-2', 'gold', 'decor', 0, base + SHH + 0.12, 0, SH + 0.1, 0.12, SH + 0.1);

  // Rampe Hof -> untere Terrasse (34 Grad)
  draft.ramp(
    `${prefix}-ramp-keep`,
    'concrete',
    { x: site.x, y: base, z: site.z + R - 4 },
    { x: site.x, y: base + KHH, z: site.z + KH },
    4
  );

  // Ost-Annex als Zwischenplateau, dann eine lange Rampe auf die obere Terrasse
  box('keep-annex', 'concrete', 'solid', KH + 6, base + KHH - 0.25, 0, 6, 0.25, 5);
  deck(base + KHH, KH, KH + 12, -5, 5);
  draft.ramp(
    `${prefix}-ramp-summit`,
    'metal',
    { x: site.x + KH + 12, y: base + KHH, z: site.z },
    { x: site.x + SH, y: base + SHH, z: site.z },
    3.2
  );

  // --- Bruecken ----------------------------------------------------------
  // Wehrgang-Bruecke zwischen den beiden Nordtuermen (auf Turmhoehe)
  const bridgeZ = R - 2;
  box('bridge-north', 'metal', 'solid', 0, base + THH - 0.25, bridgeZ, R - 2, 0.25, 1.9);
  deck(base + THH, -(R - 2), R - 2, bridgeZ - 1.9, bridgeZ + 1.9);
  for (const side of [-1, 1] as const) {
    box(`bridge-north-rail-${side}`, 'metal', 'decor', 0, base + THH + 0.7, bridgeZ + side * 1.75, R - 2, 0.5, 0.15);
  }

  // Viadukt vom Bergfried-Gipfel zur Nordbruecke - zwei Pfeiler tragen ihn
  box('viaduct', 'metal', 'solid', 0, base + SHH - 0.25, (SH + bridgeZ) / 2, 1.75, 0.25, (bridgeZ - SH) / 2 + 1.9);
  deck(base + SHH, -1.75, 1.75, SH, bridgeZ + 1.9);
  box('viaduct-pillar-1', 'concrete', 'decor', 0, base + (KHH + SHH) / 2, SH + 2, 0.7, (SHH - KHH) / 2, 0.7);
  box('viaduct-pillar-2', 'concrete', 'decor', 0, base + SHH / 2, bridgeZ, 0.7, SHH / 2, 0.7);

  // --- Truhen ------------------------------------------------------------
  // Vier goldene Truhen je Festung: Gipfel, untere Terrasse, Nordbruecke, Turm
  draft.chest(`chest-${prefix}-summit`, site.x, base + SHH, site.z, 0, 'golden', `${site.name}: Bergfried-Gipfel`);
  draft.chest(
    `chest-${prefix}-terrace`,
    site.x - KH + 3,
    base + KHH,
    site.z - KH + 3,
    Math.PI / 2,
    'golden',
    `${site.name}: untere Terrasse`
  );
  draft.chest(`chest-${prefix}-bridge`, site.x - 6, base + THH, site.z + bridgeZ, 0, 'golden', `${site.name}: Nordbruecke`);
  draft.chest(
    `chest-${prefix}-tower`,
    site.x + (R - 2),
    base + THH,
    site.z - (R - 2),
    0,
    'golden',
    `${site.name}: Suedost-Turm`
  );

  // --- Feste Waffen-Spawns ----------------------------------------------
  draft.loot(site.x, base + SHH, site.z, 'sniper', `${site.name}: Gipfel`);
  draft.loot(site.x - (R - 2), base + THH, site.z + bridgeZ, 'rocket', `${site.name}: Nordbruecke`);
  draft.loot(site.x + (R - 2), base + THH, site.z - (R - 2), 'minigun', `${site.name}: Suedost-Turm`);
  // Maschinengewehr auf dem Nordwest-Turm: Gegenstueck zur Minigun im Suedosten
  draft.loot(site.x - (R - 2), base + THH, site.z - (R - 2), 'lmg', `${site.name}: Nordwest-Turm`);

  // --- Hof-Deckung -------------------------------------------------------
  // Vor der Landmarke eingetragen: `canPlace` meidet sonst den ganzen Bauplatz.
  const clutter: readonly MapPropKind[] = ['crate', 'barrel', 'crate', 'barrel', 'container'];
  for (let index = 0; index < 10; index += 1) {
    const angle = siteRandom.range(0, Math.PI * 2);
    const distance = siteRandom.range(KH + 3, R - 4);
    const kind = clutter[index % clutter.length]!;
    const size =
      kind === 'container'
        ? { sx: 5.2, sy: 2.6, sz: 2.5 }
        : kind === 'crate'
          ? { sx: 2.2, sy: 2, sz: 2.2 }
          : { sx: 1, sy: 1.4, sz: 1 };

    draft.tryProp({
      kind,
      x: round(site.x + Math.cos(angle) * distance, 1),
      z: round(site.z + Math.sin(angle) * distance, 1),
      sx: size.sx,
      sy: size.sy,
      sz: size.sz,
      rotY: Math.round(siteRandom.range(0, 360)),
    });
  }

  draft.landmark('fortress', site.x, site.z, 34, site.name);
}

// --- Welt -----------------------------------------------------------------

export interface OpenWorld {
  readonly seed: number;
  readonly map: ArenaMap;
  readonly terrain: TerrainGenerator;
  /** Hohes Gras: Zonen fuer Optik und Tarn-Gameplay */
  readonly tallGrass: TallGrassField;
  readonly sites: readonly WorldSite[];
  readonly jumpPads: readonly JumpPad[];
  /** Fels-Ring-Monument ueber dem Hauptsee */
  readonly landmark: RockArch;
  /** Tropical-Plateau-Arena im Zentrum (120 x 120 m) */
  readonly plateau: TropicalPlateau;
  /** Dynamische Explosiv-Faesser (Server-RigidBodies, Client-Sync) */
  readonly barrels: readonly BarrelSpawn[];
  /** Mittelpunkt des groessten Sees (Landmarke, Ufer-Pads) */
  readonly lake: { x: number; z: number; cells: number };
  /** Mittelpunkt der Welt (Startplatz, Orientierungspunkt) */
  readonly plaza: { x: number; z: number; y: number };
  readonly waterLevel: number;
}

/**
 * Baut die komplette offene Welt fuer einen Seed.
 *
 * Reihenfolge ist wichtig und fest: Landschaft -> Bauplaetze -> Bauwerke ->
 * Deckung -> Startpunkte -> Sprungpads. Nur so sind Server und Client
 * bit-identisch.
 */
export function generateOpenWorld(worldSeed: number): OpenWorld {
  const seed = normalizeSeed(worldSeed);
  const halfSize = WORLD.halfSize;

  // 1. Landschaft (noch ohne Plateaus)
  const terrain = new TerrainGenerator(seed, {
    halfSize,
    resolution: OPEN_WORLD.terrainResolution,
    maxHeight: OPEN_WORLD.mountainHeight + 4,
    minHeight: OPEN_WORLD.lakeDepth - 4,
    cliffs: false,
    rimFadeStart: 10,
    rimFadeEnd: 32,
    edgeHeight: OPEN_WORLD.waterLevel,
    shaper: (x, z) => sampleOpenHeight(seed, x, z),
  });

  // 2. Bauplaetze: vier Festungen auf den Diagonalen, leicht ausgewuerfelt
  const sites: WorldSite[] = [];
  const siteRandom = new SeededRandom(hashSeed(seed, 4242));
  const radius = 158 + siteRandom.range(-10, 10);

  for (let index = 0; index < OPEN_WORLD.fortresses; index += 1) {
    const angle = Math.PI / 4 + (index * Math.PI) / 2 + siteRandom.range(-0.08, 0.08);
    const target = {
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
    };
    sites.push(
      pickSite(seed, index, target, (x, z) => terrain.getHeightAt(x, z), halfSize)
    );
  }

  // 3. Plateaus einebnen - Festungen zuerst, dann der zentrale Startplatz
  for (const site of sites) {
    terrain.flattenArea(site.x, site.z, OPEN_WORLD.siteRadius + 4, 16, site.y);
  }

  // 3b. Felsbogen: groessten See finden, markantesten Gipfel daneben waehlen
  // und dessen Plateau einebnen. Das passiert **vor** dem Kartenentwurf,
  // damit Baum, Truhen und Props auf der neuen Hoehe stehen.
  const lake = findMainLakeCenter(terrain);
  const landmarkSite = pickRockArchSite(
    terrain,
    lake,
    sites.map((site) => ({ x: site.x, z: site.z, r: 82 }))
  );
  terrain.flattenArea(landmarkSite.x, landmarkSite.z, 38, 18, landmarkSite.y);

  const plazaY = round(
    clampTo(terrain.getHeightAt(0, 0), 2.5, 30),
    2
  );
  // Die 120 x 120 m Arena steht auf einer eingeebneten Basis. Der Rasen der
  // Plateaus liegt darueber; der Boden darunter bleibt begehbar (Tunnel).
  terrain.flattenArea(0, 0, 62, 18, plazaY);

  // 3c. Hohes Gras auf den gruenen Huegeln. Erst nach dem Einebnen: die Zonen
  // meiden die Festungsplateaus und die Arena, damit kein Halm in einer Mauer
  // oder unter einer Klippe steht. Server und Client lesen dieselbe Liste.
  const tallGrass = new TallGrassField(
    generateTallGrassZones(seed, [
      ...sites.map((site) => ({ x: site.x, z: site.z, r: OPEN_WORLD.siteRadius + 12 })),
      { x: landmarkSite.x, z: landmarkSite.z, r: 30 },
    ]),
    seed
  );
  activeTallGrass = tallGrass;

  // 4. Karte bauen
  const draft = new MapDraft(seed, {
    halfSize,
    rim: halfSize - 6,
    spawnClearance: 3.2,
  });

  // Startpunkte stehen vor dem Bauen fest: drei je Festung im Hof und je einer
  // fuer die Bots, die im Hof bzw. auf dem Startplatz warten.
  const fortPlayerSpawns: SpawnPoint[] = sites.flatMap((site) => [
    // Ganze Meter: bleibt im f32-Zustand exakt und ist auf der Karte lesbar
    { x: Math.round(site.x - 19), z: Math.round(site.z + 19) },
    { x: Math.round(site.x + 19), z: Math.round(site.z + 19) },
    { x: Math.round(site.x), z: Math.round(site.z - 23) },
  ]);
  const fortBotSpawns: SpawnPoint[] = sites.map((site) => ({
    x: Math.round(site.x - 19),
    z: Math.round(site.z - 19),
  }));

  // Startpunkte der Plateau-Arena: Hauptdeck, Terrassen und Klippenfuss.
  // Sie tragen ihre Hoehe direkt im Punkt, damit niemand unter der Klippe
  // aufwacht (der Server setzt sonst die Gelaendehoehe ein).
  const arenaSpawns = plateauSpawnPoints(0, 0, plazaY);
  // Arena zuerst: der erste Beitritt landet auf dem Plateau, nicht in einer
  // der vier Festungen am Kartenrand.
  const playerSpawns: SpawnPoint[] = [...arenaSpawns.players, ...fortPlayerSpawns];
  const botSpawns: SpawnPoint[] = [...arenaSpawns.bots, ...fortBotSpawns];

  // Vor dem Bauen reservieren, damit Deckung keinen Startpunkt zustellt
  draft.reserveSpawns([...playerSpawns, ...botSpawns]);

  // 4b. Tropical-Plateau-Arena im Zentrum: gestufte Klippen, Hoehlentunnel,
  // Holzbruecken und Felsbogen. Sie ersetzt den alten Obelisken-Startplatz.
  const plateau = buildTropicalPlateau(draft, { x: 0, z: 0, baseY: plazaY });

  // 4c. Felsbogen der offenen Welt: sein `landmark`-Eintrag haelt spaetere
  // Props aus dem Monument heraus.
  const landmark = buildRockArch(draft, landmarkSite, lake);

  for (const site of sites) {
    buildFortress(draft, site, new SeededRandom(hashSeed(seed, 700 + site.index)));
  }

  // 5. Die Arena selbst ist die Landmarke - kein Obelisk mehr noetig.

  // 6. Deckung in der freien Wildbahn (Felsen, Container, Kisten, Faesser)
  const scatter = new SeededRandom(hashSeed(seed, 5150));
  const scatterKinds: readonly MapPropKind[] = ['rock', 'rock', 'crate', 'container', 'barrel'];
  const limit = halfSize - 26;

  for (let attempt = 0; attempt < 420 && draft.props.length < 220; attempt += 1) {
    const x = round(scatter.range(-limit, limit), 1);
    const z = round(scatter.range(-limit, limit), 1);
    const kind = scatterKinds[scatter.int(scatterKinds.length)]!;

    const size =
      kind === 'rock'
        ? { sx: round(scatter.range(1.8, 3.6), 1), sy: round(scatter.range(1.1, 2.4), 1), sz: round(scatter.range(1.8, 3.6), 1) }
        : kind === 'container'
          ? { sx: 5.2, sy: 2.6, sz: 2.5 }
          : kind === 'crate'
            ? { sx: 2.2, sy: 2, sz: 2.2 }
            : { sx: 1, sy: 1.4, sz: 1 };

    draft.tryProp({
      kind,
      x,
      z,
      sx: size.sx,
      sy: size.sy,
      sz: size.sz,
      rotY: Math.round(scatter.range(0, 360)),
    });
  }

  // 7. Karte abschliessen
  const map = draft.build(playerSpawns, botSpawns);

  // 8. Sprungpads: eines je Festung (zielt auf die naechste) plus Bergpads
  const jumpPads = buildJumpPads({
    seed,
    fortresses: sites.map((site) => ({ x: site.x, z: site.z, y: site.y })),
    heightAt: (x, z) => terrain.getHeightAt(x, z),
    halfSize,
    peakCount: 4,
    minPeakHeight: OPEN_WORLD.hillHeight + 12,
    exclude: [
      ...sites.map((site) => ({ x: site.x, z: site.z, r: 60 })),
      // Kein Sprungpad mitten in der Plateau-Arena
      { x: 0, z: 0, r: 82 },
    ],
    landmark: { x: landmark.x, z: landmark.z, y: landmark.y },
    lake,
    shoreCount: 3,
  });

  // 9. Explosiv-Faesser: deterministisch, aber erst nach der Karte - so kann
  // die Platzierung Waende, Truhen und Startpunkte aus der fertigen Karte
  // respektieren.
  const barrels = generateBarrels({
    map,
    sites: sites.map((site) => ({ x: site.x, z: site.z, y: site.y, name: site.name })),
    landmark,
    lake,
    heightAt: (x, z) => terrain.getHeightAt(x, z),
  });

  return {
    seed,
    map,
    terrain,
    tallGrass,
    sites,
    jumpPads,
    landmark,
    plateau,
    barrels,
    lake,
    plaza: { x: 0, z: 0, y: plazaY },
    waterLevel: OPEN_WORLD.waterLevel,
  };
}

/**
 * Kurzbeschreibung fuer das Server-Log.
 *
 * Enthaelt bewusst die Hoehenspanne und die Anzahl der Seen-Zellen: damit
 * sieht man sofort, ob ein Seed eine brauchbare Welt erzeugt hat.
 */
export function describeWorld(world: OpenWorld): string {
  const { map, terrain } = world;
  const heights = terrain.heightSamples;
  let min = Infinity;
  let max = -Infinity;
  let water = 0;

  for (let index = 0; index < heights.length; index += 1) {
    const value = heights[index]!;
    if (value < min) min = value;
    if (value > max) max = value;
    if (value < world.waterLevel) water += 1;
  }

  const waterShare = Math.round((water / heights.length) * 100);
  const golden = map.chests.filter((chest) => chest.tier === 'golden').length;

  return (
    `Seed ${world.seed}: ${map.halfSize * 2} x ${map.halfSize * 2} m, ` +
    `Hoehen ${min.toFixed(1)} .. ${max.toFixed(1)} m (${waterShare}% Wasser), ` +
    `${world.sites.length} Festungen, ${map.boxes.length} Bauwerk-Boxen, ` +
    `${map.props.length} Props, ${golden} goldene Truhen, ${world.jumpPads.length} Sprungpads, ` +
    `${world.barrels.length} Explosiv-Faesser, Felsbogen auf ${world.landmark.y.toFixed(1)} m, ` +
    `${world.tallGrass.zones.length} Graszonen`
  );
}

/** Nur fuer Werkzeuge: Anzahl der Chunks je Kante (480 / 64 = 7,5 -> 8). */
export function chunkCount(): number {
  return Math.ceil(WORLD.size / WORLD.chunkSize);
}

/** Nur fuer Werkzeuge: Kantenlaenge eines Chunks an Index `i` (Randchunks kuerzer). */
export function chunkExtent(index: number): { min: number; max: number } {
  const min = -WORLD.halfSize + index * WORLD.chunkSize;
  const max = Math.min(WORLD.halfSize, min + WORLD.chunkSize);
  return { min, max };
}
