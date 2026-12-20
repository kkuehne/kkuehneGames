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
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { WeaponId } from '../weapons/WeaponTypes';

/** Materialklasse - bestimmt Textur und PBR-Werte im Client. */
export type ArenaSurface = 'concrete' | 'metal' | 'wood' | 'gold';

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
}

/** Rampe als Verbindung zwischen zwei Nav-Ebenen. */
export interface ArenaNavRamp {
  readonly id: string;
  readonly lowLayer: number;
  readonly highLayer: number;
  readonly low: { readonly x: number; readonly y: number; readonly z: number };
  readonly high: { readonly x: number; readonly y: number; readonly z: number };
  readonly width: number;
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

/** Nur fuer Doku und Tests: halbe Kantenlaenge der Arena. */
export const ARENA_HALF_SIZE = ARENA.halfSize;
