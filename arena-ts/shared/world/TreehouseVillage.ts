/**
 * TreehouseVillage - ein Baumhaus-Dorf mit luftigen Haengebruecken.
 *
 * Ein `worldSeed` beschreibt auch dieses Dorf: 3-4 grosse Baumhaeuser auf
 * einem bewaldeten Huegel, verbunden durch leicht durchhaengende Bruecken aus
 * einzelnen Holzplanken. Server (Rapier, NavGrid) und Client (Three.js) rufen
 * dieselbe Funktion auf - Koordinaten, Planken und Bruecken koennen dadurch
 * nicht auseinander laufen.
 *
 * Aufbau:
 *
 * 1. **Bauplatz** (`pickVillageSite`) - trockener, flacher Huegel abseits von
 *    Festungen, Felsbogen und Plateau-Arena. Deterministisch aus dem Seed.
 * 2. **Baumhaeuser** (`layoutTreehouses`) - im Kreis um den Bauplatz, Veranda
 *    12-16 m ueber dem eigenen Boden. Das erste Haus bekommt eine Rampe.
 * 3. **Haengebruecken** (`buildBridge`) - zwischen den Veranden, Planke fuer
 *    Planke. Jede Planke ist ein eigenes Bauteil (`BridgePlankSystem`).
 *
 * Diese Datei beschreibt Daten und schreibt sie in den Kartenentwurf. Die
 * Geometrie steht in `TreehouseLayout.ts`, die Collider in
 * `TreehousePhysics.ts`, die Modelle im Client.
 */

import type { ArenaRect } from '../map/ArenaLayout';
import { hashSeed, SeededRandom } from '../map/MapGenerator';
import { MapDraft, round } from '../map/MapTemplates';
import type { TerrainGenerator } from '../terrain/TerrainGenerator';

import {
  buildBridge,
  layoutTreehouses,
  pickVillageSite,
  planRamp,
  type VillageSite,
} from './TreehouseLayout';

const DEG = Math.PI / 180;

/** Masse eines Baumhauses und seiner Bruecken (Meter). */
export const TREEHOUSE = {
  /** So viele Baumhaeuser entstehen (4, wenn der Huegel es hergibt) */
  minCount: 3,
  maxCount: 4,
  /** Veranda-Hoehe ueber dem eigenen Boden - 12 bis 16 m */
  minDeckHeight: 12,
  maxDeckHeight: 16,
  /** Aussenkante der Veranda */
  deckRadius: 5.6,
  /** Breite des umlaufenden Verandabodens */
  verandaWidth: 1.6,
  /** Halbe Kantenlaenge der Kabine */
  cabinHalf: 3.4,
  cabinHeight: 2.9,
  /** Firsthoehe des Schraegdachs ueber der Kabine */
  roofRise: 1.6,
  /** Radius der gruenen Krone ueber dem Dach */
  crownRadius: 3.4,
  /** Radius des dicken Baumstamms */
  trunkRadius: 1.45,
  /** Breite der Laufbahn einer Haengebruecke */
  bridgeWidth: 2.4,
  /** Abstand zwischen zwei Planken */
  plankSpacing: 0.58,
  /** Laenge einer Planke entlang der Bruecke */
  plankLength: 0.52,
  plankThickness: 0.13,
  /** Durchhang in der Brueckenmitte */
  sag: 0.6,
  /** Hoehe des Seilgelanders ueber der Laufbahn */
  railHeight: 1.05,
  /** Trefferpunkte einer Planke (zerstoerbares Holz-Bauteil) */
  plankHp: 120,
  /** Baeume rund um das Dorf */
  treeCount: 26,
  /** Aufstiegs-Rampe vom Boden zur Veranda */
  rampWidth: 2.2,
  rampAngle: 40,
  /** Abstand der Baumhaeuser vom Dorfmittelpunkt */
  minSpacing: 18,
  maxSpacing: 23,
} as const;

export interface TreehousePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Aufstieg vom Boden zur Veranda (begehbare Rampe mit Trittstufen-Optik). */
export interface TreehouseRamp {
  readonly from: TreehousePoint;
  readonly to: TreehousePoint;
  readonly width: number;
}

/** Ein Baumhaus. Alle Hoehen sind absolut (Weltenheiten). */
export interface TreehouseSite {
  readonly id: string;
  readonly index: number;
  readonly label: string;
  readonly x: number;
  readonly z: number;
  /** Gelaendehoehe am Stammfuss */
  readonly groundY: number;
  /**
   * Veranda-Hoehe ueber dem **Dorfboden** (12 bis 16 m). Ueber dem eigenen
   * Boden steht sie hoeher, wenn das Haus im Hang steht - der Stamm wird dort
   * einfach laenger.
   */
  readonly height: number;
  /** Standhoehe der Veranda */
  readonly deckY: number;
  readonly deckRadius: number;
  readonly cabinHalf: number;
  readonly cabinHeight: number;
  readonly roofRise: number;
  readonly trunkRadius: number;
  /** Blickrichtung der Kabine (Grad, Tuer zeigt zum Dorfmittelpunkt) */
  readonly rotY: number;
  readonly ramp?: TreehouseRamp;
  readonly chestId: string;
}

/** Eine einzelne Holzplanke einer Haengebruecke. */
export interface TreehousePlank {
  readonly id: string;
  readonly bridgeId: string;
  readonly index: number;
  readonly x: number;
  /** Oberkante der Planke = begehbare Flaeche */
  readonly y: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly halfLength: number;
  readonly halfThick: number;
  /** Neigung um X (Grad) - folgt dem Durchhang */
  readonly rotX: number;
  /** Drehung um Y (Grad) - Richtung der Bruecke */
  readonly rotY: number;
}

export interface TreehouseBridge {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly from: TreehousePoint;
  readonly to: TreehousePoint;
  readonly length: number;
  readonly sag: number;
  readonly planks: readonly TreehousePlank[];
}

export interface TreehouseVillage {
  readonly label: string;
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly radius: number;
  readonly treehouses: readonly TreehouseSite[];
  readonly bridges: readonly TreehouseBridge[];
  /** Alle Planken aller Bruecken (flach, fuer Physik und Tests) */
  readonly planks: readonly TreehousePlank[];
  readonly chestIds: readonly string[];
}

/** Kreisflaeche, die das Dorf meidet (Festungen, Arena, Felsbogen). */
export interface VillageExclusion {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

/**
 * Baut das Baumhaus-Dorf in einen Kartenentwurf und gibt seine Daten zurueck.
 *
 * Der Aufrufer hat das Gelaende schon erzeugt (Plateaus der Festungen und der
 * Arena sind eingeebnet). Hier entstehen:
 *
 * - Nav-Decks der Veranden (Bots duerfen oben laufen, Baeume wachsen nicht
 *   darunter),
 * - die Aufstiegs-Rampe als begehbares Kartenbauteil,
 * - eine goldene Truhe je Kabine,
 * - Baeume rund um das Dorf (bewaldeter Huegel),
 * - die Landmarke `treehouse` fuer Kompass und Minimap.
 */
export function buildTreehouseVillage(options: {
  readonly draft: MapDraft;
  readonly terrain: TerrainGenerator;
  readonly seed: number;
  readonly exclude?: readonly VillageExclusion[];
  readonly label?: string;
}): TreehouseVillage {
  const { draft, terrain } = options;
  const random = new SeededRandom(hashSeed(options.seed, 0x7b3e11));
  const center: VillageSite = pickVillageSite(terrain, random, options.exclude ?? []);
  const label = options.label ?? 'Baumhaeuser';
  const treehouses = layoutTreehouses(center, terrain, random);

  // Rampe fuer das erste Haus: der einzige Weg vom Boden nach oben.
  const first = treehouses[0]!;
  treehouses[0] = { ...first, ramp: planRamp(first, center, terrain) };
  const ramp = treehouses[0]!.ramp!;
  draft.ramp(`${first.id}-ramp`, 'wood', ramp.from, ramp.to, ramp.width, 0.32, true);

  // Veranden als Nav-Ebene. Das Quadrat deckt die Veranda bis an die
  // Aussenkante ab - so ist auch die Zelle am oberen Rampenende begehbar und
  // ein Bot laeuft nicht ueber die runde Kante hinaus.
  const deckHalf = TREEHOUSE.deckRadius + 0.6;
  for (const site of treehouses) {
    const rect: ArenaRect = {
      minX: site.x - deckHalf,
      maxX: site.x + deckHalf,
      minZ: site.z - deckHalf,
      maxZ: site.z + deckHalf,
    };
    draft.deck(site.deckY, rect, true);
    draft.chest(
      site.chestId,
      round(site.x + Math.sin(site.rotY * DEG) * site.cabinHalf * 0.45, 1),
      site.deckY,
      round(site.z + Math.cos(site.rotY * DEG) * site.cabinHalf * 0.45, 1),
      site.rotY * DEG,
      'golden',
      `${site.label}: Kabine`
    );
  }

  // Bruecken als geschlossener Ring - jedes Haus haengt an beiden Nachbarn.
  const bridges: TreehouseBridge[] = [];
  for (let index = 0; index < treehouses.length; index += 1) {
    const bridge = buildBridge(index, treehouses[index]!, treehouses[(index + 1) % treehouses.length]!);
    if (bridge) bridges.push(bridge);
  }

  // Wald ringsum: grosse Baeume, die das Dorf einrahmen. Erst nach den
  // Bruecken, damit kein Stamm mitten in einer Laufbahn steht.
  const bridgeHeads = bridges.map((bridge) => bridge.from);
  for (let index = 0; index < TREEHOUSE.treeCount; index += 1) {
    const angle = (index / TREEHOUSE.treeCount) * Math.PI * 2 + random.range(-0.06, 0.06);
    const distance = random.range(TREEHOUSE.deckRadius + 7, 44);
    const x = center.x + Math.cos(angle) * distance;
    const z = center.z + Math.sin(angle) * distance;
    if (treehouses.some((site) => Math.hypot(site.x - x, site.z - z) < site.deckRadius + 3.5)) continue;
    if (bridgeHeads.some((point) => Math.hypot(point.x - x, point.z - z) < 3.5)) continue;
    if (Math.abs(x) > draft.bounds.rim - 2 || Math.abs(z) > draft.bounds.rim - 2) continue;

    const width = round(random.range(0.65, 0.95), 2);
    draft.tryProp({
      kind: 'tree',
      x: round(x, 1),
      z: round(z, 1),
      sx: width,
      sy: round(random.range(8.5, 13), 1),
      sz: width,
      rotY: Math.round(random.range(0, 360)),
    });
  }

  // Landmarke zuletzt: sie reserviert den Platz fuer spaetere Streu-Props.
  draft.landmark('treehouse', center.x, center.z, 40, label, center.y);

  return {
    label,
    x: center.x,
    z: center.z,
    y: center.y,
    radius: 40,
    treehouses,
    bridges,
    planks: bridges.flatMap((bridge) => bridge.planks),
    chestIds: treehouses.map((site) => site.chestId),
  };
}


/**
 * Zufaelliger Respawn-Punkt auf einer Baumhaus-Veranda.
 *
 * Die Veranda ist ein Ring um die Kabine: innen die Wand (`cabinHalf`), aussen
 * die Deckkante (`deckRadius`). Ein Punkt genau in der Mitte laege **im Haus** -
 * deshalb wird Winkel und Radius gezogen. Hoehe ist die Veranda (`deckY`).
 *
 * `random` ist einsetzbar (Tests), Standard ist `Math.random`.
 */
export function treehouseRespawnPoint(
  village: TreehouseVillage,
  random: () => number = Math.random
): TreehousePoint | null {
  const sites = village.treehouses;
  if (sites.length === 0) return null;

  const index = Math.min(sites.length - 1, Math.floor(random() * sites.length));
  const site = sites[index]!;

  const angle = random() * Math.PI * 2;
  // 0,7 m Abstand zur Kabinenwand und zur Deckkante - niemand spawnt in der Wand
  // oder mit einem Fuss in der Luft.
  const inner = site.cabinHalf + 0.7;
  const outer = Math.max(inner, site.deckRadius - 0.7);
  const radius = inner + random() * (outer - inner);

  return {
    x: site.x + Math.cos(angle) * radius,
    y: site.deckY,
    z: site.z + Math.sin(angle) * radius,
  };
}

/**
 * Startpunkte fuer Bots: gleichmaessig im Veranda-Ring verteilt.
 *
 * `perHouse` Punkte je Baumhaus (Standard 6) - bei hoechstens 24 Bots bekommt
 * jeder einen eigenen Punkt, ohne dass `spawnFor` den Versatz-Ring braucht
 * (der koennte in die Kabine schieben).
 */
export function treehouseSpawnPoints(
  village: TreehouseVillage,
  perHouse = 6
): TreehousePoint[] {
  const points: TreehousePoint[] = [];
  for (const site of village.treehouses) {
    const inner = site.cabinHalf + 0.8;
    const radius = (inner + Math.max(inner, site.deckRadius - 0.8)) / 2;
    for (let index = 0; index < perHouse; index += 1) {
      const angle = (index / perHouse) * Math.PI * 2 + site.index * 0.6;
      points.push({
        x: site.x + Math.cos(angle) * radius,
        y: site.deckY,
        z: site.z + Math.sin(angle) * radius,
      });
    }
  }
  return points;
}
