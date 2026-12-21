/**
 * ArenaLayout - die eine Wahrheit ueber den Aufbau der Arena.
 *
 * Server (Rapier) und Client (Rapier + Meshes) bauen ihre Welt ausschliesslich
 * aus diesen Daten. Deshalb koennen die statischen Collider nicht auseinander
 * laufen: es gibt nur eine Liste.
 *
 * Drei markante Bauwerke, alle punktsymmetrisch (180 Grad) und in X gespiegelt:
 *
 *   1. Wachturm in der Mitte - zwei Etagen (Deck bei 4,4 m, Spitze bei 7,4 m),
 *      begehbare Rampen von Nord und Sued, goldene Truhe ganz oben.
 *   2. Zwei Bruecken auf 4,4 m, die den Turm mit den Seitenplattformen
 *      verbinden (Ost und West).
 *   3. Ueberdachter Tunnel unter dem Turm hindurch - Pfeiler, niedrige Waende,
 *      versteckte Truhe im Dunkeln.
 *
 * Alle Masse sind Weltenheiten; `y` ist immer der Mittelpunkt der Box.
 */

import type { CrateDefinition, SpawnPoint } from '../config/GameConfig';
import { ARENA } from '../config/GameConfig';
import { MapDraft } from './MapTemplates';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { WeaponId } from '../weapons/WeaponTypes';

/**
 * Materialklasse - bestimmt Textur und PBR-Werte im Client.
 *
 * `cliff` ist die braune Schachbrett-Klippe (Erdbloecke mit Fugen),
 * `grass` der leuchtend gruene Rasen der Plateau-Oberseiten, `rope` das
 * Seilgeländer der Holzbruecken.
 */
export type ArenaSurface = 'concrete' | 'metal' | 'wood' | 'gold' | 'cliff' | 'grass' | 'rope';

/**
 * Rolle einer Box:
 * - `solid`  traegt Kollision und blockiert am Boden laufende Figuren
 * - `ramp`   ist eine begehbare Schraege (kein Hindernis im NavGrid)
 * - `decor`  ist Zierrat (Goldkanten), das niemanden aufhaelt
 */
export type ArenaRole = 'solid' | 'ramp' | 'decor';

export interface ArenaBox {
  readonly id: string;
  readonly surface: ArenaSurface;
  readonly role: ArenaRole;
  /** Mittelpunkt */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Halbe Kantenlaengen */
  readonly hx: number;
  readonly hy: number;
  readonly hz: number;
  /** Neigung um X in Grad (Rampen), wird vor der Y-Drehung angewandt */
  readonly rotX: number;
  /** Drehung um Y in Grad */
  readonly rotY: number;
}

/** Rechteck in der XZ-Ebene (fuer die Bot-Navigation). */
export interface ArenaRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/**
 * Eine begehbare Decksflaeche fuer das mehrstufige Navigationsraster.
 *
 * Das NavGrid kennt Hoehen: Boden, Deck (4,4 m) und Spitze (7,4 m) sind eigene
 * Ebenen. Eine Ebene entsteht nur dort, wo es wirklich eine Flaeche gibt -
 * unter einer Bruecke bleibt der Boden frei.
 */
export interface ArenaNavDeck {
  /** Ebene im NavGrid (0 = Boden, 1 = Deck, 2 = Spitze) */
  readonly layer: number;
  /** Standhoehe in Weltenheiten */
  readonly height: number;
  readonly rects: readonly ArenaRect[];
  readonly note: string;
  /** true = Plateau-Ebene, die das Bot-NavGrid als eigene Etage kennen soll */
  readonly nav?: boolean;
}

/** Rampe als Verbindung zwischen zwei Nav-Ebenen. */
export interface ArenaNavRamp {
  readonly id: string;
  readonly lowLayer: number;
  readonly highLayer: number;
  readonly low: { readonly x: number; readonly y: number; readonly z: number };
  readonly high: { readonly x: number; readonly y: number; readonly z: number };
  readonly width: number;
  /** true = Rampe fuer die Bot-Navigation (Plateau statt Festungsdeko) */
  readonly nav?: boolean;
}

/** Truhen-Platz aus dem Layout (y = Standflaeche). */
export interface ArenaChestAnchor {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Blickrichtung des Deckels in Radiant */
  readonly rotY: number;
  readonly tier: ChestTier;
  readonly note: string;
  /**
   * true = diese Truhe wirft keine Waffe ab.
   *
   * Gesetzt, wenn direkt daneben schon eine feste Waffe liegt: "hoechstens
   * eine Waffe pro Lootkiste und keine weitere Waffe in unmittelbarer Naehe".
   */
  readonly weaponFree?: boolean;
}

export type ChestTier = 'normal' | 'golden';

/** Fester Waffen-Spawn auf hoher Position. */
export interface ArenaLootAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly weaponId: WeaponId;
  readonly note: string;
}

// --- Eckdaten der Bauwerke ------------------------------------------------

export const ARENA_HEIGHTS = {
  /** Oberkante des Turmdecks = Bruecken und Plattformen */
  deck: 4.4,
  /** Oberkante der obersten Turmebene (goldene Truhe) */
  summit: 7.4,
  /** Dicke aller Decken und Plattformen */
  slab: 0.4,
} as const;

export const TOWER = {
  /** Halbe Kantenlaenge des Deichsels */
  deckHalf: 7,
  /** Halbe Kantenlaenge der Spitze */
  summitHalf: 3,
  /** Halbe Dicke der Tunnelwaende (Innenkante) */
  tunnelHalfWidth: 2.95,
  tunnelWallHeight: 1.3,
  tunnelPillarHeight: 4,
} as const;

export const PLATFORM = {
  /** Mittelpunkt in X (Ost; West ist gespiegelt) */
  centerX: 21,
  halfX: 6,
  halfZ: 7,
} as const;

export const BRIDGE = {
  /** Mittelpunkt in Z (Nord; Sued ist gespiegelt) */
  centerZ: 4.5,
  /** Halbe Breite der Laufbahn */
  halfWidth: 1.8,
  /** Von der Turmkante bis an die Plattform (beide exakt buendig) */
  fromX: 7,
  toX: 15,
} as const;

// --- Bausteine ------------------------------------------------------------

const boxes: ArenaBox[] = [];
/** Rampen zusaetzlich als Nav-Verbindungen (from = Fuss, to = Auflage). */
const navRamps: ArenaNavRamp[] = [];

function push(box: ArenaBox): ArenaBox {
  boxes.push(box);
  return box;
}

function box(
  id: string,
  surface: ArenaSurface,
  role: ArenaRole,
  center: readonly [number, number, number],
  half: readonly [number, number, number],
  rotX = 0,
  rotY = 0
): ArenaBox {
  return {
    id,
    surface,
    role,
    x: center[0],
    y: center[1],
    z: center[2],
    hx: half[0],
    hy: half[1],
    hz: half[2],
    rotX,
    rotY,
  };
}

/** Ein Bauteil plus sein Spiegelbild an der X-Achse (Ost <-> West). */
function pairX(
  id: string,
  surface: ArenaSurface,
  role: ArenaRole,
  center: readonly [number, number, number],
  half: readonly [number, number, number],
  rot?: { x?: number; y?: number }
): void {
  const rotX = rot?.x ?? 0;
  const rotY = rot?.y ?? 0;
  push(box(`${id}-e`, surface, role, center, half, rotX, rotY));
  push(box(`${id}-w`, surface, role, [-center[0], center[1], center[2]], half, rotX, -rotY));
}

/** Ein Bauteil plus sein Spiegelbild an der Z-Achse (Nord <-> Sued). */
function pairZ(
  id: string,
  surface: ArenaSurface,
  role: ArenaRole,
  center: readonly [number, number, number],
  half: readonly [number, number, number],
  rot?: { x?: number; y?: number }
): void {
  const rotX = rot?.x ?? 0;
  const rotY = rot?.y ?? 0;
  push(box(`${id}-n`, surface, role, center, half, rotX, rotY));
  push(box(`${id}-s`, surface, role, [center[0], center[1], -center[2]], half, rotX, -rotY));
}

/** Bauteil gespiegelt an X und Z (vier Ecken). */
function quadXZ(
  id: string,
  surface: ArenaSurface,
  role: ArenaRole,
  center: readonly [number, number, number],
  half: readonly [number, number, number]
): void {
  for (const [sx, sz] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const) {
    push(box(`${id}-${sx > 0 ? 'e' : 'w'}${sz > 0 ? 'n' : 's'}`, surface, role, [center[0] * sx, center[1], center[2] * sz], half));
  }
}

/**
 * Begehbare Schraege: die Oberflaeche laeuft von `from` (Fuss) nach `to`
 * (Auflage). Die Box ist um die Querachse gekippt und um Y gedreht - genau
 * wie eine gebaute Rampe, damit Rapiers Character-Controller sie ersteigt.
 */
function ramp(
  id: string,
  surface: ArenaSurface,
  from: { x: number; z: number; y: number },
  to: { x: number; z: number; y: number },
  width: number,
  thickness = 0.35
): ArenaBox {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const run = Math.hypot(dx, dz);
  const rise = to.y - from.y;
  const length = Math.hypot(run, rise);

  const tilt = -Math.atan2(rise, run);
  const yaw = Math.atan2(dx, dz);
  const toDeg = 180 / Math.PI;

  navRamps.push({
    id,
    lowLayer: navLayerForHeight(from.y),
    highLayer: navLayerForHeight(to.y),
    low: { x: from.x, y: from.y, z: from.z },
    high: { x: to.x, y: to.y, z: to.z },
    width,
  });

  return push(
    box(
      id,
      surface,
      'ramp',
      [
        (from.x + to.x) / 2,
        (from.y + to.y) / 2 - (thickness / 2) * Math.cos(tilt),
        (from.z + to.z) / 2,
      ],
      [width / 2, thickness / 2, length / 2],
      tilt * toDeg,
      yaw * toDeg
    )
  );
}

/** Nav-Ebene zu einer Standhoehe (0 Boden, 1 Deck, 2 Spitze). */
export function navLayerForHeight(height: number): number {
  if (height <= 0.6) return 0;
  if (height <= ARENA_HEIGHTS.deck + 0.6) return 1;
  return 2;
}

// --- Wachturm -------------------------------------------------------------

const deckHalf = TOWER.deckHalf;
const deckTop = ARENA_HEIGHTS.deck;
const slab = ARENA_HEIGHTS.slab;
const summitTop = ARENA_HEIGHTS.summit;

// Deck (erste Etage) - liegt komplett ueber dem Tunnel.
push(
  box('tower-deck', 'concrete', 'solid', [0, deckTop - slab / 2, 0], [deckHalf, slab / 2, deckHalf])
);

// Vier Eckstuetzten vom Boden bis unter das Deck.
quadXZ('tower-leg', 'concrete', 'solid', [deckHalf - 0.7, deckTop / 2, deckHalf - 0.7], [0.35, deckTop / 2, 0.35]);

// Zwei begehbare Rampen zum Deck (Nord und Sued), Breite 3,6.
ramp('tower-ramp-n', 'metal', { x: 0, z: 16, y: 0 }, { x: 0, z: deckHalf, y: deckTop }, 3.6);
ramp('tower-ramp-s', 'metal', { x: 0, z: -16, y: 0 }, { x: 0, z: -deckHalf, y: deckTop }, 3.6);

// Spitze (zweite Etage).
const summitHalf = TOWER.summitHalf;
push(
  box('tower-summit', 'concrete', 'solid', [0, summitTop - slab / 2, 0], [summitHalf, slab / 2, summitHalf])
);

// Vier Pfosten tragen die Spitze.
quadXZ('tower-summit-post', 'metal', 'solid', [2.2, (deckTop + summitTop - slab) / 2, 2.2], [0.16, (summitTop - slab - deckTop) / 2, 0.16]);

// Rampen vom Deck zur Spitze (Nord und Sued).
ramp(
  'tower-ramp-top-n',
  'metal',
  { x: 0, z: 6.8, y: deckTop },
  { x: 0, z: summitHalf, y: summitTop },
  3.4
);
ramp(
  'tower-ramp-top-s',
  'metal',
  { x: 0, z: -6.8, y: deckTop },
  { x: 0, z: -summitHalf, y: summitTop },
  3.4
);

// Deckung auf dem Deck (links und rechts des Aufstiegs).
pairX('tower-cover', 'metal', 'solid', [4.6, deckTop + 0.45, 0], [0.3, 0.45, 1.6]);

// Goldene Kanten: markieren die Etagen und leuchten im Bloom.
pairX('tower-deck-trim-x', 'gold', 'decor', [deckHalf, deckTop + 0.07, 0], [0.12, 0.07, deckHalf]);
pairZ('tower-deck-trim-z', 'gold', 'decor', [0, deckTop + 0.07, deckHalf], [deckHalf, 0.07, 0.12]);
pairX('tower-summit-trim-x', 'gold', 'decor', [summitHalf, summitTop + 0.06, 0], [0.1, 0.06, summitHalf]);
pairZ('tower-summit-trim-z', 'gold', 'decor', [0, summitTop + 0.06, summitHalf], [summitHalf, 0.06, 0.1]);

// Kleine Posten auf der Spitze (Deckung, damit man oben nicht frei steht).
quadXZ('tower-summit-post-top', 'metal', 'solid', [summitHalf - 0.25, summitTop + 0.5, summitHalf - 0.25], [0.12, 0.5, 0.12]);

// --- Tunnel unter dem Turm ------------------------------------------------

const tunnel = TOWER.tunnelHalfWidth;

// Zwei niedrige Waende bilden den Durchgang (Deckung, kein Sichtschutz nach oben).
pairZ('tunnel-wall', 'concrete', 'solid', [0, TOWER.tunnelWallHeight / 2, tunnel], [deckHalf, TOWER.tunnelWallHeight / 2, 0.15]);

// Sechs Pfeiler tragen das Deck ueber dem Tunnel (zwei Reihen, drei Stellen).
for (const x of [-5.4, 0, 5.4]) {
  pairZ(`tunnel-pillar-${x}`, 'concrete', 'solid', [x, TOWER.tunnelPillarHeight / 2, 2.6], [0.3, TOWER.tunnelPillarHeight / 2, 0.3]);
}

// --- Bruecken -------------------------------------------------------------

const bridgeHalf = (BRIDGE.toX - BRIDGE.fromX) / 2;
const bridgeCenter = (BRIDGE.fromX + BRIDGE.toX) / 2;
const bridgeZ = BRIDGE.centerZ;

/*
 * Jede Bruecke laeuft in zwei Segmenten von der Turmkante (x = 7) bis an die
 * Plattform (x = 15). Das Turmdeck selbst fuellt die Mitte - so gibt es keine
 * doppelt uebereinanderliegenden Flächen (kein Z-Fighting).
 */
for (const zSign of [1, -1] as const) {
  const suffix = zSign > 0 ? 'n' : 's';
  const z = bridgeZ * zSign;

  for (const xSign of [1, -1] as const) {
    const side = xSign > 0 ? 'e' : 'w';

    push(
      box(
        `bridge-${suffix}-${side}`,
        'metal',
        'solid',
        [bridgeCenter * xSign, deckTop - slab / 2, z],
        [bridgeHalf, slab / 2, BRIDGE.halfWidth]
      )
    );

    // Gelaender auf beiden Seiten - man kann nicht versehentlich abstuerzen.
    for (const railSign of [1, -1] as const) {
      push(
        box(
          `bridge-${suffix}-${side}-rail-${railSign > 0 ? 'a' : 'b'}`,
          'metal',
          'solid',
          [bridgeCenter * xSign, deckTop + 0.55, z + railSign * (BRIDGE.halfWidth + 0.08)],
          [bridgeHalf, 0.55, 0.08]
        )
      );
    }

    // Eine Stuetze unter jedem Segment.
    push(
      box(
        `bridge-${suffix}-${side}-post`,
        'concrete',
        'solid',
        [11.5 * xSign, (deckTop - slab) / 2, z],
        [0.4, (deckTop - slab) / 2, 0.4]
      )
    );
  }
}

// --- Seitenplattformen ----------------------------------------------------

const platformHalfX = PLATFORM.halfX;
const platformHalfZ = PLATFORM.halfZ;

for (const sign of [1, -1] as const) {
  const suffix = sign > 0 ? 'e' : 'w';
  const cx = PLATFORM.centerX * sign;

  push(
    box(`platform-${suffix}`, 'concrete', 'solid', [cx, deckTop - slab / 2, 0], [platformHalfX, slab / 2, platformHalfZ])
  );
}

// Vier Stuetzen je Plattform (innen und aussen, Nord und Sued).
quadXZ('platform-post-in', 'concrete', 'solid', [16.5, (deckTop - slab) / 2, 5.5], [0.5, (deckTop - slab) / 2, 0.5]);
quadXZ('platform-post-out', 'concrete', 'solid', [25.5, (deckTop - slab) / 2, 5.5], [0.5, (deckTop - slab) / 2, 0.5]);

// Gelaender an der Aussenkante.
pairX('platform-rail-out', 'metal', 'solid', [PLATFORM.centerX + platformHalfX - 0.15, deckTop + 0.5, 0], [0.15, 0.5, platformHalfZ]);

// Gelaender an Nord- und Suedkante, mit Luecke fuer die Rampen (x 18,9..23,1).
const parapetInner = 18.9;
const parapetOuter = PLATFORM.centerX + platformHalfX;
for (const zSign of [1, -1] as const) {
  for (const xSign of [1, -1] as const) {
    const innerWidth = (parapetInner - (PLATFORM.centerX - platformHalfX)) / 2;
    const outerWidth = (parapetOuter - 23.1) / 2;
    const innerCenter = (PLATFORM.centerX - platformHalfX + parapetInner) / 2;
    const outerCenter = (23.1 + parapetOuter) / 2;

    push(
      box(
        `platform-rail-${zSign > 0 ? 'n' : 's'}-${xSign > 0 ? 'e' : 'w'}-in`,
        'metal',
        'solid',
        [innerCenter * xSign, deckTop + 0.5, zSign * platformHalfZ],
        [innerWidth, 0.5, 0.15]
      )
    );
    push(
      box(
        `platform-rail-${zSign > 0 ? 'n' : 's'}-${xSign > 0 ? 'e' : 'w'}-out`,
        'metal',
        'solid',
        [outerCenter * xSign, deckTop + 0.5, zSign * platformHalfZ],
        [outerWidth, 0.5, 0.15]
      )
    );
  }
}

// Rampen vom Boden auf die Plattformen (Nord und Sued je Seite).
for (const xSign of [1, -1] as const) {
  for (const zSign of [1, -1] as const) {
    ramp(
      `platform-ramp-${xSign > 0 ? 'e' : 'w'}-${zSign > 0 ? 'n' : 's'}`,
      'metal',
      { x: PLATFORM.centerX * xSign, z: 15 * zSign, y: 0 },
      { x: PLATFORM.centerX * xSign, z: platformHalfZ * zSign, y: deckTop },
      4
    );
  }
}

// --- Frachtcontainer (Metall, Deckung im offenen Feld) --------------------

quadXZ('container', 'metal', 'solid', [13, 1.3, 13], [2.5, 1.3, 1.25]);

/** Alle strukturellen Boxen der Arena (ohne Boden und ohne Kisten). */
export const ARENA_STRUCTURES: readonly ArenaBox[] = boxes;

// --- Kisten ---------------------------------------------------------------

/**
 * Acht Holzkisten als Deckung im offenen Feld. Bewusst ohne Zufall: Server und
 * Client bauen exakt dieselben Koerper, und Spiegeln aendert nichts an den
 * Massen.
 */
const CRATE_SIZE = { w: 2.6, h: 2.4, d: 2.6 } as const;
const CRATE_COLOR = 0x8a6a44;

function crate(x: number, z: number): CrateDefinition {
  return {
    x,
    z,
    w: CRATE_SIZE.w,
    h: CRATE_SIZE.h,
    d: CRATE_SIZE.d,
    y: CRATE_SIZE.h / 2,
    color: CRATE_COLOR,
  };
}

export const ARENA_CRATES: readonly CrateDefinition[] = [
  crate(9.5, 20.5),
  crate(-9.5, 20.5),
  crate(9.5, -20.5),
  crate(-9.5, -20.5),
  crate(20.5, 20.5),
  crate(-20.5, 20.5),
  crate(20.5, -20.5),
  crate(-20.5, -20.5),
];

// --- Startpunkte ----------------------------------------------------------

/**
 * Zehn Startpunkte im aeusseren Ring. Der Turm steht in der Mitte, deshalb
 * gibt es dort keinen Spawn mehr.
 */
export const ARENA_SPAWN_POINTS: readonly SpawnPoint[] = [
  { x: 0, z: 25 },
  { x: 0, z: -25 },
  { x: 24, z: 24 },
  { x: -24, z: 24 },
  { x: 24, z: -24 },
  { x: -24, z: -24 },
  { x: 11, z: 26 },
  { x: -11, z: 26 },
  { x: 11, z: -26 },
  { x: -11, z: -26 },
];

// --- Truhen ---------------------------------------------------------------

export const ARENA_CHESTS: readonly ArenaChestAnchor[] = [
  {
    id: 'chest-field-n',
    x: 0,
    y: 0,
    z: -18,
    rotY: 0,
    tier: 'normal',
    note: 'Offenes Feld Nord',
  },
  {
    id: 'chest-field-s',
    x: 0,
    y: 0,
    z: 18,
    rotY: Math.PI,
    tier: 'normal',
    note: 'Offenes Feld Sued',
  },
  {
    id: 'chest-tower-top',
    x: 0,
    y: summitTop,
    z: 0,
    rotY: 0,
    tier: 'golden',
    note: 'Ganz oben auf dem Wachturm - nur ueber die Rampen erreichbar',
  },
  {
    id: 'chest-tunnel',
    x: 0,
    y: 0,
    z: 0,
    rotY: Math.PI / 2,
    tier: 'normal',
    note: 'Versteckt im Tunnel unter dem Turm',
  },
  {
    id: 'chest-platform-e',
    x: 23,
    y: deckTop,
    z: 0,
    rotY: -Math.PI / 2,
    tier: 'normal',
    note: 'Ostplattform',
  },
  {
    id: 'chest-platform-w',
    x: -23,
    y: deckTop,
    z: 0,
    rotY: Math.PI / 2,
    tier: 'normal',
    note: 'Westplattform',
  },
];

// --- Feste Waffen-Spawns --------------------------------------------------

export const ARENA_LOOT_SPAWNS: readonly ArenaLootAnchor[] = [
  { x: 20, y: deckTop, z: 0, weaponId: 'sniper', note: 'Ostplattform' },
  { x: -20, y: deckTop, z: 0, weaponId: 'minigun', note: 'Westplattform' },
  { x: 11, y: deckTop, z: bridgeZ, weaponId: 'rocket', note: 'Nordbruecke' },
];

// --- Kollisionen ----------------------------------------------------------

/**
 * Fussabdruecke aller Koerper, die eine laufende Figur aufhalten. Nur Boxen,
 * die in Knie- bis Kopfhoehe liegen, zaehlen: Decken und Bruecken liegen
 * darueber und blockieren den Boden darunter nicht.
 */
function collectBlockers(includeRamps: boolean): ArenaRect[] {
  const bandLow = 0.35;
  const bandHigh = 1.9;
  const result: ArenaRect[] = [];

  for (const item of ARENA_STRUCTURES) {
    if (item.role === 'decor') continue;
    if (item.role === 'ramp' && !includeRamps) continue;

    const bottom = item.y - item.hy;
    const top = item.y + item.hy;
    if (top <= bandLow || bottom >= bandHigh) continue;

    // Gedrehte Grundflaeche als achsenparalleles Rechteck
    const angle = (item.rotY * Math.PI) / 180;
    const cos = Math.abs(Math.cos(angle));
    const sin = Math.abs(Math.sin(angle));
    const extentX = item.hx * cos + item.hz * sin;
    const extentZ = item.hx * sin + item.hz * cos;

    result.push({
      minX: item.x - extentX,
      maxX: item.x + extentX,
      minZ: item.z - extentZ,
      maxZ: item.z + extentZ,
    });
  }

  return result;
}

export const ARENA_GROUND_BLOCKERS: readonly ArenaRect[] = collectBlockers(false);

/**
 * Bodenhindernisse plus Rampenflaechen - die grobe 2D-Variante.
 *
 * Das mehrstufige `NavGrid` nutzt stattdessen `ARENA_GROUND_BLOCKERS` und
 * haengt die Rampen als Kanten zwischen den Ebenen ein (`ARENA_NAV_RAMPS`).
 * Diese Liste bleibt fuer Werkzeuge und Tests, die bewusst nur eine flache
 * Sperrkarte brauchen.
 */
export const ARENA_NAV_BLOCKERS: readonly ArenaRect[] = collectBlockers(true);

/**
 * Begehbare Decksflaechen ueber dem Boden.
 *
 * Daraus legt `NavGrid` eigene Ebenen an: Turmdeck, beide Bruecken und die
 * Seitenplattformen teilen sich die 4,4-m-Ebene, die Turmspitze ist die
 * 7,4-m-Ebene. Ohne diese Ebenen wuerde ein Bot unter einer Bruecke
 * entlanglaufen statt sie zu ueberqueren.
 */
export const ARENA_NAV_DECKS: readonly ArenaNavDeck[] = [
  {
    layer: 1,
    height: ARENA_HEIGHTS.deck,
    rects: [
      // Turmdeck
      {
        minX: -TOWER.deckHalf,
        maxX: TOWER.deckHalf,
        minZ: -TOWER.deckHalf,
        maxZ: TOWER.deckHalf,
      },
      // Seitenplattformen Ost und West
      {
        minX: PLATFORM.centerX - PLATFORM.halfX,
        maxX: PLATFORM.centerX + PLATFORM.halfX,
        minZ: -PLATFORM.halfZ,
        maxZ: PLATFORM.halfZ,
      },
      {
        minX: -PLATFORM.centerX - PLATFORM.halfX,
        maxX: -PLATFORM.centerX + PLATFORM.halfX,
        minZ: -PLATFORM.halfZ,
        maxZ: PLATFORM.halfZ,
      },
      // Bruecken (Nord und Sued, je Ost und West)
      {
        minX: BRIDGE.fromX,
        maxX: BRIDGE.toX,
        minZ: BRIDGE.centerZ - BRIDGE.halfWidth,
        maxZ: BRIDGE.centerZ + BRIDGE.halfWidth,
      },
      {
        minX: -BRIDGE.toX,
        maxX: -BRIDGE.fromX,
        minZ: BRIDGE.centerZ - BRIDGE.halfWidth,
        maxZ: BRIDGE.centerZ + BRIDGE.halfWidth,
      },
      {
        minX: BRIDGE.fromX,
        maxX: BRIDGE.toX,
        minZ: -BRIDGE.centerZ - BRIDGE.halfWidth,
        maxZ: -BRIDGE.centerZ + BRIDGE.halfWidth,
      },
      {
        minX: -BRIDGE.toX,
        maxX: -BRIDGE.fromX,
        minZ: -BRIDGE.centerZ - BRIDGE.halfWidth,
        maxZ: -BRIDGE.centerZ + BRIDGE.halfWidth,
      },
    ],
    note: 'Turmdeck, zwei Bruecken, zwei Seitenplattformen',
  },
  {
    layer: 2,
    height: ARENA_HEIGHTS.summit,
    rects: [
      {
        minX: -TOWER.summitHalf,
        maxX: TOWER.summitHalf,
        minZ: -TOWER.summitHalf,
        maxZ: TOWER.summitHalf,
      },
    ],
    note: 'Turmspitze mit goldener Truhe',
  },
];

/**
 * Alle Rampen der Arena als Verbindung zwischen zwei Nav-Ebenen.
 * Gefuellt von `ramp()` - so kann keine Rampe im Raster fehlen.
 */
export const ARENA_NAV_RAMPS: readonly ArenaNavRamp[] = navRamps;

/** Prueft, ob ein Punkt in einer Box liegt (fuer Tests und Werkzeuge). */
export function pointInsideBox(point: { x: number; y: number; z: number }, item: ArenaBox): boolean {
  const angle = (-item.rotY * Math.PI) / 180;
  const dx = point.x - item.x;
  const dz = point.z - item.z;
  const localX = dx * Math.cos(angle) - dz * Math.sin(angle);
  const localZ = dx * Math.sin(angle) + dz * Math.cos(angle);
  const localY = point.y - item.y;

  if (Math.abs(localX) > item.hx || Math.abs(localZ) > item.hz) return false;
  if (Math.abs(localY) > item.hy) return false;

  // Neigung um X beruecksichtigen (nur Rampen)
  if (item.rotX !== 0) {
    const tilt = (-item.rotX * Math.PI) / 180;
    const tiltedY = localY * Math.cos(tilt) - localZ * Math.sin(tilt);
    if (Math.abs(tiltedY) > item.hy) return false;
  }

  return true;
}

/**
 * Baut Boden, Kisten und alle Bauwerke in eine Physikwelt.
 *
 * Server und Client rufen dieselbe Funktion auf - damit sind die statischen
 * Collider beider Seiten zwangslaeufig identisch (gleiche Anzahl, gleiche
 * Masse, gleiche Drehungen).
 */
export function buildArenaPhysics(physics: PhysicsWorld): number {
  physics.addArenaFloor();

  for (const crate of ARENA_CRATES) physics.addCrate(crate);

  for (const item of ARENA_STRUCTURES) {
    physics.addBox({
      x: item.x,
      y: item.y,
      z: item.z,
      halfX: item.hx,
      halfY: item.hy,
      halfZ: item.hz,
      rotationXDeg: item.rotX,
      rotationYDeg: item.rotY,
      kind: 'arena',
    });
  }

  return 1 + ARENA_CRATES.length + ARENA_STRUCTURES.length;
}

/**
 * Truhen als statische Koerper.
 *
 * Sie stehen fest, sind aber interaktiv: ein Treffer mit `kind = 'crate'`
 * oeffnet die Truhe mit dieser `ownerId`. Client und Server bauen sie aus
 * derselben Liste, damit die Figur des Spielers nicht durch eine Truhe laeuft,
 * die der Server als Wand kennt.
 */
export function buildChestPhysics(physics: PhysicsWorld): number {
  for (const chest of ARENA_CHESTS) {
    physics.addBox({
      x: chest.x,
      y: chest.y + 0.45,
      z: chest.z,
      halfX: 0.62,
      halfY: 0.45,
      halfZ: 0.45,
      rotationYDeg: (chest.rotY * 180) / Math.PI,
      kind: 'crate',
      ownerId: chest.id,
    });
  }

  return ARENA_CHESTS.length;
}

// --- Tropical Plateau: die gespielte 120 x 120 m Arena --------------------

/**
 * Kennzahlen der Plateau-Landschaft.
 *
 * Die Hoehen sind **relativ zur eingeebneten Basis** (`baseY`). Im Spiel
 * steht die Arena im Zentrum der offenen Welt; damit Server, Client und Tests
 * dieselben absoluten Hoehen sehen, rechnet `buildTropicalPlateau()` sie
 * einmal in `baseY + top` um.
 */
export const PLATEAU = {
  /** Kantenlaenge der Arena */
  size: 120,
  half: 60,
  /** Dicke der Rasenschicht auf jeder Klippe */
  grass: 0.34,
  /** Der Rasen steht rundum leicht ueber die Klippe hinaus */
  lip: 0.45,
  /** Standhoehen der Ebenen (relativ) */
  tiers: {
    main: 6.3,
    north: 12.3,
    south: 9.3,
    east: 8.3,
    west: 4.3,
  },
  /** Durchlaufender Hoehlentunnel unter dem Hauptplateau */
  tunnel: {
    minX: -16.5,
    maxX: -7.5,
    height: 4.8,
    zMin: -22,
    zMax: 22,
  },
  /** Felsbogen-Monument auf der Nordterrasse */
  arch: {
    radius: 6.2,
    tube: 1.4,
    depth: 2.3,
    segments: 22,
    openCos: -0.55,
    centerHeight: 6.4,
  },
} as const;

/** Rechteck einer Plateau-Ebene in lokalen Metern. */
interface PlateauRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

const MAIN_RECT: PlateauRect = { minX: -30, maxX: 30, minZ: -22, maxZ: 22 };
const NORTH_RECT: PlateauRect = { minX: -24, maxX: 24, minZ: 32, maxZ: 52 };
const SOUTH_RECT: PlateauRect = { minX: -24, maxX: 24, minZ: -52, maxZ: -32 };
const EAST_RECT: PlateauRect = { minX: 38, maxX: 58, minZ: -16, maxZ: 16 };
const WEST_RECT: PlateauRect = { minX: -58, maxX: -38, minZ: -16, maxZ: 16 };

/** Ergebnis des Arena-Baus - Minimap, Kompass und Tests lesen daraus. */
export interface TropicalPlateau {
  readonly center: { readonly x: number; readonly z: number };
  readonly baseY: number;
  readonly arch: {
    readonly x: number;
    readonly z: number;
    readonly y: number;
    readonly crownY: number;
    readonly chestId: string;
  };
  readonly tiers: readonly number[];
}

/** Kleiner deterministischer Zufall fuer die Bepflanzung (kein Import-Zyklus). */
function plantRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Eine Klippen-Ebene: brauner Block-Sockel plus leicht ueberstehender Rasen.
 *
 * Der Sockel reicht von der Basis bis knapp unter die Rasenschicht; die
 * Rasenplatte ist rundum `lip` breiter und bildet so die leuchtende Kante,
 * die man von weitem sieht.
 */
function addTerrace(
  draft: MapDraft,
  id: string,
  centerX: number,
  centerZ: number,
  rect: PlateauRect,
  topLocal: number,
  baseY: number,
  note: string
): void {
  const top = baseY + topLocal;
  const cliffTop = top - PLATEAU.grass;
  const width = rect.maxX - rect.minX;
  const depth = rect.maxZ - rect.minZ;
  const x = centerX + (rect.minX + rect.maxX) / 2;
  const z = centerZ + (rect.minZ + rect.maxZ) / 2;

  draft.box(
    `${id}-cliff`,
    'cliff',
    'solid',
    [x, (baseY + cliffTop) / 2, z],
    [width / 2, (cliffTop - baseY) / 2, depth / 2]
  );

  draft.box(
    `${id}-grass`,
    'grass',
    'solid',
    [x, top - PLATEAU.grass / 2, z],
    [width / 2 + PLATEAU.lip, PLATEAU.grass / 2, depth / 2 + PLATEAU.lip]
  );

  draft.deck(
    top,
    {
      minX: x - width / 2 - PLATEAU.lip,
      maxX: x + width / 2 + PLATEAU.lip,
      minZ: z - depth / 2 - PLATEAU.lip,
      maxZ: z + depth / 2 + PLATEAU.lip,
    },
    true
  );
  draft.landmark('bridge', x, z, Math.hypot(width, depth) / 2, note, top);
}

/**
 * Holzbruecke mit Seilgeländer.
 *
 * Die Laufbahn ist eine echte Rampe (dieselbe Rechnung wie beim Bauen), damit
 * Rapier und NavGrid sie ersteigen. Die Seile und Pfosten sind `decor`: sie
 * sehen aus wie ein Geländer, halten aber niemanden auf.
 */
function addRopeBridge(
  draft: MapDraft,
  id: string,
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  width: number
): void {
  const thickness = 0.3;
  draft.ramp(id, 'wood', from, to, width, thickness, true);

  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const run = Math.hypot(dx, dz);
  const rise = to.y - from.y;
  const length = Math.hypot(run, rise);
  const tilt = -Math.atan2(rise, run);
  const yaw = Math.atan2(dx, dz);
  const perpX = Math.cos(yaw);
  const perpZ = -Math.sin(yaw);
  const midX = (from.x + to.x) / 2;
  const midZ = (from.z + to.z) / 2;
  const midY = (from.y + to.y) / 2;
  const toDeg = 180 / Math.PI;

  for (const side of [-1, 1] as const) {
    const offset = side * (width / 2 + 0.08);
    const railX = midX + perpX * offset;
    const railZ = midZ + perpZ * offset;

    // Zwei Seile: unten und oben. Das obere ist die eigentliche Handauflage.
    for (const [height, thicknessHalf] of [
      [0.52, 0.035],
      [1.0, 0.045],
    ] as const) {
      draft.box(
        `${id}-rope-${side}-${height}`,
        'rope',
        'decor',
        [railX, midY + height, railZ],
        [thicknessHalf, thicknessHalf, length / 2],
        tilt * toDeg,
        yaw * toDeg
      );
    }

    // Pfosten im gleichen Abstand wie die Seilsegmente
    const posts = Math.max(2, Math.round(length / 3));
    for (let step = 1; step < posts; step += 1) {
      const t = step / posts;
      const px = from.x + dx * t + perpX * offset;
      const pz = from.z + dz * t + perpZ * offset;
      const py = from.y + rise * t;
      draft.box(
        `${id}-post-${side}-${step}`,
        'wood',
        'decor',
        [px, py + 0.5, pz],
        [0.075, 0.5, 0.075]
      );
    }
  }
}

/** Felsbogen auf einer Plateau-Ebene, inklusive Krone, Truhe und Zugang. */
function addRockArchArena(
  draft: MapDraft,
  centerX: number,
  centerZ: number,
  baseTop: number
): TropicalPlateau['arch'] {
  const ring = PLATEAU.arch;
  const cx = centerX;
  const cz = centerZ;
  const cy = baseTop + ring.centerHeight;
  const crownTop = cy + ring.radius + ring.tube;

  // Der Ring liegt in der YZ-Ebene - der Durchgang zeigt entlang X.
  // Der unterste erhaltene Block ist der Ansatzpunkt fuer die seitliche
  // Steinsaeule; ohne sie haengt das Ringende ueber dem Terrassenboden.
  let lowestRingBlock: { cos: number; y: number; z: number } | null = null;

  for (let index = 0; index < ring.segments; index += 1) {
    const angle = (index / ring.segments) * Math.PI * 2;
    const cos = Math.cos(angle);
    if (cos < ring.openCos) continue; // Durchgang am Boden

    const y = cy + cos * ring.radius;
    const z = cz + Math.sin(angle) * ring.radius;
    const tangent = (Math.PI * ring.radius) / ring.segments + 0.3;

    if (!lowestRingBlock || cos < lowestRingBlock.cos) {
      lowestRingBlock = { cos, y, z };
    }

    draft.box(
      `pt-arch-${index}`,
      'cliff',
      'solid',
      [cx, y, z],
      [ring.depth, ring.tube, tangent],
      (angle * 180) / Math.PI,
      0
    );
  }

  // Goldene Kanten markieren das Ringloch von weitem (Bloom greift sie ab)
  draft.box('pt-arch-gold-left', 'gold', 'decor', [cx, cy, cz - ring.radius], [ring.depth + 0.1, ring.tube + 0.1, 0.14]);
  draft.box('pt-arch-gold-right', 'gold', 'decor', [cx, cy, cz + ring.radius], [ring.depth + 0.1, ring.tube + 0.1, 0.14]);
  draft.box('pt-arch-gold-top', 'gold', 'decor', [cx, crownTop - 0.02, cz], [ring.depth + 0.1, 0.1, 0.45]);

  // Zwei breite Fuesse direkt unter den Ringenden; in der Mitte bleibt der
  // Durchgang frei. Die Saeule darueber schliesst Ring und Fundament nahtlos.
  if (lowestRingBlock) {
    const legZ = lowestRingBlock.z;
    const footTop = baseTop + 0.9;
    const legTop = lowestRingBlock.y + ring.tube * 0.55;
    const legHeight = Math.max(0.25, legTop - footTop);

    for (const side of [-1, 1] as const) {
      const z = side > 0 ? legZ : cz - (legZ - cz);

      draft.box(
        `pt-arch-foot-${side}`,
        'cliff',
        'solid',
        [cx, baseTop + 0.45, z],
        [2.6, 0.45, 1.5]
      );
      draft.box(
        `pt-arch-leg-${side}`,
        'cliff',
        'solid',
        [cx, footTop + legHeight / 2, z],
        [ring.depth * 0.82, legHeight / 2, ring.tube * 0.9]
      );
    }
  }

  // Begehbare Krone aus Holz; die Truhe steht genau in der Mitte.
  draft.box('pt-arch-crown', 'wood', 'solid', [cx, crownTop - 0.16, cz], [2.9, 0.16, 2.2]);
  draft.deck(
    crownTop,
    { minX: cx - 2.9, maxX: cx + 2.9, minZ: cz - 2.2, maxZ: cz + 2.2 },
    true
  );

  const chestId = 'chest-arch-crown';
  draft.chest(chestId, cx, crownTop, cz, 0, 'golden', 'Felsbogen: Krone');

  // Zugang: lange Holzrampe von der Terrasse bis auf die Krone (36 Grad)
  const rampStartX = cx - 22;
  const rampEndX = cx - 2.9;
  addRopeBridge(
    draft,
    'pt-arch-ramp',
    { x: rampStartX, y: baseTop, z: cz },
    { x: rampEndX, y: crownTop, z: cz },
    3
  );

  // Stuetzen unter der Rampe - Deko, damit niemand darunter haengen bleibt
  for (let step = 1; step <= 4; step += 1) {
    const t = step / 5;
    const px = rampStartX + (rampEndX - rampStartX) * t;
    const py = baseTop + (crownTop - baseTop) * t;
    draft.box(
      `pt-arch-ramp-post-${step}`,
      'wood',
      'decor',
      [px, (baseTop + py) / 2, cz],
      [0.22, (py - baseTop) / 2, 0.22]
    );
  }

  draft.loot(cx, crownTop, cz, 'sniper', 'Felsbogen: Krone');
  draft.landmark('rock-arch', cx, cz, 14, 'Felsbogen', baseTop);

  return { x: cx, z: cz, y: baseTop, crownY: crownTop, chestId };
}

/**
 * Baut die Tropical-Plateau-Arena in einen Kartenentwurf.
 *
 * Der Aufrufer hat den Platz vorher eingeebnet (`baseY`). Alle Teile sind
 * normale `ArenaBox`-Bausteine und `deck`-Flaechen - Server (Rapier) und
 * Client (Three.js) bauen daraus **exakt dieselben Collider**.
 */
export function buildTropicalPlateau(
  draft: MapDraft,
  options: { x?: number; z?: number; baseY: number }
): TropicalPlateau {
  const centerX = options.x ?? 0;
  const centerZ = options.z ?? 0;
  const baseY = options.baseY;
  const top = (local: number): number => baseY + local;

  // --- Hauptplateau mit durchlaufendem Tunnel ---------------------------
  const mainTop = top(PLATEAU.tiers.main);
  const mainCliffTop = mainTop - PLATEAU.grass;
  const tunnel = PLATEAU.tunnel;
  const tunnelCenterX = centerX + (tunnel.minX + tunnel.maxX) / 2;
  const mainHalfZ = (MAIN_RECT.maxZ - MAIN_RECT.minZ) / 2;
  const mainCenterZ = centerZ + (MAIN_RECT.minZ + MAIN_RECT.maxZ) / 2;

  // Linker Sockel (bis an die Tunnelwand)
  draft.box(
    'pt-main-cliff-w',
    'cliff',
    'solid',
    [centerX + (MAIN_RECT.minX + tunnel.minX) / 2, (baseY + mainCliffTop) / 2, mainCenterZ],
    [(tunnel.minX - MAIN_RECT.minX) / 2, (mainCliffTop - baseY) / 2, mainHalfZ]
  );

  // Rechter Sockel
  draft.box(
    'pt-main-cliff-e',
    'cliff',
    'solid',
    [centerX + (tunnel.maxX + MAIN_RECT.maxX) / 2, (baseY + mainCliffTop) / 2, mainCenterZ],
    [(MAIN_RECT.maxX - tunnel.maxX) / 2, (mainCliffTop - baseY) / 2, mainHalfZ]
  );

  // Decke ueber dem Tunnel (der Hohlraum bleibt wirklich frei)
  const tunnelCeilingBottom = top(tunnel.height);
  draft.box(
    'pt-main-tunnel-ceiling',
    'cliff',
    'solid',
    [tunnelCenterX, (tunnelCeilingBottom + mainCliffTop) / 2, mainCenterZ],
    [(tunnel.maxX - tunnel.minX) / 2, (mainCliffTop - tunnelCeilingBottom) / 2, mainHalfZ]
  );

  // Durchgehende Rasenplatte mit ueberstehender Kante
  draft.box(
    'pt-main-grass',
    'grass',
    'solid',
    [centerX + (MAIN_RECT.minX + MAIN_RECT.maxX) / 2, mainTop - PLATEAU.grass / 2, mainCenterZ],
    [
      (MAIN_RECT.maxX - MAIN_RECT.minX) / 2 + PLATEAU.lip,
      PLATEAU.grass / 2,
      mainHalfZ + PLATEAU.lip,
    ]
  );
  draft.deck(
    mainTop,
    {
      minX: centerX + MAIN_RECT.minX - PLATEAU.lip,
      maxX: centerX + MAIN_RECT.maxX + PLATEAU.lip,
      minZ: centerZ + MAIN_RECT.minZ - PLATEAU.lip,
      maxZ: centerZ + MAIN_RECT.maxZ + PLATEAU.lip,
    },
    true
  );

  // Tunnel: Holzbalken, warme Lampen und ein Portal an beiden Enden
  for (let index = 0; index < 5; index += 1) {
    const z = centerZ - 16 + index * 8;
    draft.box(
      `pt-tunnel-beam-${index}`,
      'wood',
      'decor',
      [tunnelCenterX, top(tunnel.height) - 0.24, z],
      [(tunnel.maxX - tunnel.minX) / 2, 0.22, 0.3]
    );
    draft.box(
      `pt-tunnel-lamp-${index}`,
      'gold',
      'decor',
      [tunnelCenterX, top(tunnel.height) - 0.62, z + 3.2],
      [0.16, 0.16, 0.16]
    );
  }

  for (const zSign of [-1, 1] as const) {
    const z = centerZ + zSign * MAIN_RECT.maxZ;
    for (const x of [tunnel.minX + 0.4, tunnel.maxX - 0.4]) {
      draft.box(
        `pt-tunnel-port-post-${zSign}-${x}`,
        'cliff',
        'solid',
        [centerX + x, baseY + 2.45, z],
        [0.4, 2.45, 0.4]
      );
    }
    draft.box(
      `pt-tunnel-port-lintel-${zSign}`,
      'cliff',
      'solid',
      [tunnelCenterX, baseY + tunnel.height + 0.2, z],
      [(tunnel.maxX - tunnel.minX) / 2 + 0.4, 0.35, 0.4]
    );
  }

  // Etwas seitlich, damit der Durchgang in der Mitte wirklich frei bleibt
  draft.chest('chest-tunnel', tunnelCenterX - 2.2, baseY, centerZ, Math.PI / 2, 'normal', 'Hoehlentunnel');
  draft.landmark('tunnel', tunnelCenterX, centerZ - 12, 8, 'Hoehlentunnel West', baseY);
  draft.landmark('tunnel', tunnelCenterX, centerZ, 8, 'Hoehlentunnel', baseY);
  draft.landmark('tunnel', tunnelCenterX, centerZ + 12, 8, 'Hoehlentunnel Ost', baseY);

  // --- Weitere Plateaus ------------------------------------------------
  addTerrace(draft, 'pt-north', centerX, centerZ, NORTH_RECT, PLATEAU.tiers.north, baseY, 'Nordterrasse');
  addTerrace(draft, 'pt-south', centerX, centerZ, SOUTH_RECT, PLATEAU.tiers.south, baseY, 'Suedterrasse');
  addTerrace(draft, 'pt-east', centerX, centerZ, EAST_RECT, PLATEAU.tiers.east, baseY, 'Ostterrasse');
  addTerrace(draft, 'pt-west', centerX, centerZ, WEST_RECT, PLATEAU.tiers.west, baseY, 'Westterrasse');

  // --- Bruecken zwischen den Ebenen ------------------------------------
  addRopeBridge(
    draft,
    'pt-bridge-north',
    { x: centerX, y: mainTop, z: centerZ + MAIN_RECT.maxZ },
    { x: centerX, y: top(PLATEAU.tiers.north), z: centerZ + NORTH_RECT.minZ },
    3.6
  );
  addRopeBridge(
    draft,
    'pt-bridge-south',
    { x: centerX, y: mainTop, z: centerZ + MAIN_RECT.minZ },
    { x: centerX, y: top(PLATEAU.tiers.south), z: centerZ + SOUTH_RECT.maxZ },
    3.6
  );
  addRopeBridge(
    draft,
    'pt-bridge-east',
    { x: centerX + MAIN_RECT.maxX, y: mainTop, z: centerZ },
    { x: centerX + EAST_RECT.minX, y: top(PLATEAU.tiers.east), z: centerZ },
    3.6
  );
  addRopeBridge(
    draft,
    'pt-bridge-west',
    { x: centerX + MAIN_RECT.minX, y: mainTop, z: centerZ },
    // Die Westterrasse liegt zwischen -58 und -38; ihre Kante zur Mitte ist
    // `maxX`. Ein Sprung auf `minX` wuerde die ganze Terrasse ueberspannen.
    { x: centerX + WEST_RECT.maxX, y: top(PLATEAU.tiers.west), z: centerZ },
    3.6
  );

  // --- Rampen vom Boden auf die Plateaus -------------------------------
  addRopeBridge(
    draft,
    'pt-ramp-main-w',
    { x: centerX - 48, y: baseY, z: centerZ - 20 },
    { x: centerX + MAIN_RECT.minX - 0.2, y: mainTop, z: centerZ - 20 },
    4.2
  );
  addRopeBridge(
    draft,
    'pt-ramp-main-e',
    { x: centerX + 48, y: baseY, z: centerZ + 20 },
    { x: centerX + MAIN_RECT.maxX + 0.2, y: mainTop, z: centerZ + 20 },
    4.2
  );
  addRopeBridge(
    draft,
    'pt-ramp-west',
    { x: centerX - 48, y: baseY, z: centerZ + 26 },
    { x: centerX - 48, y: top(PLATEAU.tiers.west), z: centerZ + WEST_RECT.maxZ + 0.2 },
    4
  );
  addRopeBridge(
    draft,
    'pt-ramp-east',
    { x: centerX + 48, y: baseY, z: centerZ - 28 },
    { x: centerX + 48, y: top(PLATEAU.tiers.east), z: centerZ + EAST_RECT.minZ - 0.2 },
    4
  );

  // --- Felsbogen-Wahrzeichen auf der Nordterrasse ----------------------
  const arch = addRockArchArena(draft, centerX, centerZ + 42, top(PLATEAU.tiers.north));

  // --- Truhen und feste Waffen-Spawns ----------------------------------
  draft.chest('chest-north', centerX + 16, top(PLATEAU.tiers.north), centerZ + 38, Math.PI, 'normal', 'Nordterrasse');
  draft.chest('chest-east', centerX + 50, top(PLATEAU.tiers.east), centerZ + 10, -Math.PI / 2, 'normal', 'Ostterrasse');
  draft.chest('chest-south', centerX, top(PLATEAU.tiers.south), centerZ - 44, 0, 'normal', 'Suedterrasse');
  draft.loot(centerX + 52, top(PLATEAU.tiers.east), centerZ - 8, 'minigun', 'Ostterrasse');
  draft.loot(centerX - 52, top(PLATEAU.tiers.west), centerZ, 'rocket', 'Westterrasse');
  draft.loot(centerX + 16, top(PLATEAU.tiers.south), centerZ - 40, 'blaster', 'Suedterrasse');
  // Maschinengewehr auf der Nordterrasse: breites Dauerfeuer als Gegengewicht
  // zur Minigun im Osten, erreichbar ueber die Nordbruecke.
  draft.loot(centerX - 16, top(PLATEAU.tiers.north), centerZ + 38, 'lmg', 'Nordterrasse');

  // --- Tropische Bepflanzung -------------------------------------------
  const random = plantRandom((centerX * 73856093) ^ (centerZ * 19349663) ^ Math.round(baseY * 1000));
  const flowerColors = [0xff5fa2, 0xffd93d, 0xff6b4a, 0x9b6bff, 0xffffff, 0x5ce1e6];

  const palmAt = (x: number, z: number, y: number): void => {
    draft.plant({
      kind: 'palm',
      x,
      z,
      y,
      sx: 0.52 + random() * 0.2,
      sy: 6.2 + random() * 2.6,
      sz: 0.52 + random() * 0.2,
      rotY: random() * 360,
    });
  };
  const rockAt = (x: number, z: number, y: number): void => {
    const width = 1.1 + random() * 1.6;
    draft.plant({
      kind: 'rock',
      x,
      z,
      y,
      sx: width,
      sy: 0.8 + random() * 1.1,
      sz: width * (0.8 + random() * 0.35),
      rotY: random() * 360,
    });
  };
  const flowersAt = (x: number, z: number, y: number, amount = 4): void => {
    for (let index = 0; index < amount; index += 1) {
      draft.plant({
        kind: 'flower',
        x: x + (random() - 0.5) * 2.6,
        z: z + (random() - 0.5) * 2.6,
        y,
        sx: 0.75 + random() * 0.4,
        sy: 0.45 + random() * 0.35,
        sz: 0.75 + random() * 0.4,
        rotY: random() * 360,
        color: flowerColors[Math.floor(random() * flowerColors.length)] ?? 0xffffff,
      });
    }
  };

  const mainY = mainTop;
  const northY = top(PLATEAU.tiers.north);
  const southY = top(PLATEAU.tiers.south);
  const eastY = top(PLATEAU.tiers.east);
  const westY = top(PLATEAU.tiers.west);

  // Hauptplateau: Palmen an den Ecken, Felsen als Deckung, Blumen dazwischen
  for (const [x, z] of [
    [-26, 18],
    [26, 18],
    [-26, -18],
    [26, -18],
    [22, 2],
    [6, 20],
  ] as const) {
    palmAt(centerX + x, centerZ + z, mainY);
  }
  for (const [x, z] of [
    [-28, 8],
    [-22, -14],
    [14, 20],
    [28, -8],
    [2, -20],
  ] as const) {
    rockAt(centerX + x, centerZ + z, mainY);
  }
  for (const [x, z] of [
    [18, 12],
    [18, -12],
    [-24, 4],
    [8, 4],
    [-4, 16],
  ] as const) {
    flowersAt(centerX + x, centerZ + z, mainY, 5);
  }

  // Nordterrasse (Felsbogen bleibt frei)
  palmAt(centerX - 21, centerZ + 50, northY);
  palmAt(centerX + 21, centerZ + 50, northY);
  palmAt(centerX - 22, centerZ + 34, northY);
  palmAt(centerX + 22, centerZ + 34, northY);
  rockAt(centerX - 18, centerZ + 46, northY);
  rockAt(centerX + 18, centerZ + 46, northY);
  flowersAt(centerX - 20, centerZ + 38, northY, 5);
  flowersAt(centerX + 20, centerZ + 38, northY, 5);

  // Suedterrasse
  palmAt(centerX - 20, centerZ - 48, southY);
  palmAt(centerX + 20, centerZ - 48, southY);
  palmAt(centerX + 22, centerZ - 36, southY);
  rockAt(centerX - 18, centerZ - 36, southY);
  rockAt(centerX + 8, centerZ - 48, southY);
  flowersAt(centerX - 10, centerZ - 38, southY, 6);
  flowersAt(centerX + 12, centerZ - 46, southY, 5);

  // Ost- und Westterrasse
  palmAt(centerX + 56, centerZ + 12, eastY);
  palmAt(centerX + 56, centerZ - 12, eastY);
  palmAt(centerX + 40, centerZ - 14, eastY);
  rockAt(centerX + 56, centerZ, eastY);
  flowersAt(centerX + 46, centerZ + 12, eastY, 5);
  flowersAt(centerX + 46, centerZ - 12, eastY, 5);

  palmAt(centerX - 56, centerZ + 12, westY);
  palmAt(centerX - 56, centerZ - 12, westY);
  palmAt(centerX - 40, centerZ + 14, westY);
  rockAt(centerX - 56, centerZ, westY);
  flowersAt(centerX - 46, centerZ + 12, westY, 5);
  flowersAt(centerX - 46, centerZ - 12, westY, 5);

  // Am Fuss der Klippen: ein paar Palmen und Blueten auf der Basis
  for (const [x, z] of [
    [-36, -28],
    [36, -28],
    [-36, 28],
    [36, 28],
    [0, 54],
    [0, -56],
  ] as const) {
    palmAt(centerX + x, centerZ + z, baseY);
  }
  flowersAt(centerX - 34, centerZ + 24, baseY, 6);
  flowersAt(centerX + 34, centerZ - 24, baseY, 6);

  return {
    center: { x: centerX, z: centerZ },
    baseY,
    arch,
    tiers: [
      mainTop,
      northY,
      southY,
      eastY,
      westY,
      arch.crownY,
    ],
  };
}

/**
 * Startpunkte auf der Arena. Die Hoehe steht direkt im Punkt - sonst wuerde
 * der Server die Figur auf die eingeebnete Basis unter die Klippe setzen.
 */
export function plateauSpawnPoints(
  centerX = 0,
  centerZ = 0,
  baseY = 0
): { readonly players: readonly SpawnPoint[]; readonly bots: readonly SpawnPoint[] } {
  const point = (x: number, z: number, tier: number): SpawnPoint => ({
    x: Math.round(centerX + x),
    z: Math.round(centerZ + z),
    y: Math.round((baseY + tier) * 100) / 100,
  });

  const main = PLATEAU.tiers.main;
  const north = PLATEAU.tiers.north;
  const south = PLATEAU.tiers.south;
  const east = PLATEAU.tiers.east;
  const west = PLATEAU.tiers.west;

  return {
    players: [
      point(6, 10, main),
      point(18, 10, main),
      point(6, -10, main),
      point(18, -10, main),
      point(-16, 36, north),
      point(16, 36, north),
      point(46, 8, east),
      point(-8, -40, south),
    ],
    bots: [
      point(-46, 0, west),
      point(-18, 48, north),
      point(52, 0, east),
      point(12, -44, south),
    ],
  };
}

/** Nur fuer Doku und Tests: halbe Kantenlaenge der Arena. */
export const ARENA_HALF_SIZE = ARENA.halfSize;
