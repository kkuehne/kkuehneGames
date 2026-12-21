/**
 * MapGenerator - deterministischer, seed-basierter Aufbau der 120-m-Arena.
 *
 * Ein `mapSeed` (uint32) geht durch einen Mulberry32-Generator. Derselbe Seed
 * liefert auf Server und Client **exakt dieselbe** Karte: gleiche Bauwerke,
 * gleiche Deckung, gleiche Startpunkte, gleiche Truhen.
 *
 * Aufbau in Sektoren (3 x 3 zu je 40 m):
 *
 *   - Kern (Mitte): zentraler Wachturm mit zwei Etagen, Tunnel-Durchgang im
 *     Erdgeschoss, zwei erhoehte Bruecken zu den Seitenplattformen.
 *   - Acht Aussensektoren: je ein markantes Bauwerk - kleiner Bunker, ueberdachter
 *     Tunnel-Durchgang, erhoehte Bruecke oder Wachposten - plus zwei
 *     Deckungsgruppen (Felsen, Container, Baeume, Kisten, Fassgruppen).
 *   - Laufwege (`lane-*`, `ring-*`): bleiben garantiert frei von Props, damit
 *     zwischen den Deckungsgruppen immer ein Weg offen ist.
 *
 * Der Generator gibt eine `ArenaMap` zurueck. Server (Rapier) und Client
 * (Three.js + Rapier) bauen ausschliesslich daraus - dieselbe Funktion,
 * dieselben Collider.
 */

import type { SpawnPoint } from '../config/GameConfig';
import type { ArenaBox } from './ArenaLayout';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { WeaponId } from '../weapons/WeaponTypes';
import { TerrainGenerator } from '../terrain/TerrainGenerator';

import {
  MAP_HEIGHTS,
  MapDraft,
  boxFootprint,
  defaultLanes,
  localToWorld,
  round,
  type ArenaMap,
  type MapLandmarkKind,
} from './MapTemplates';

// --- Zufall ---------------------------------------------------------------

/** 32-Bit-Hash: streut einen Salt deterministisch in einen neuen Seed. */
export function hashSeed(base: number, salt: number): number {
  let hash = (base ^ Math.imul((salt + 1) | 0, 0x9e3779b1)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35) >>> 0;
  return (hash ^ (hash >>> 16)) >>> 0;
}

/**
 * Mulberry32 - winziger, schneller PRNG mit 32 Bit Zustand.
 *
 * Bewusst kein `Math.random()`: die Karte muss auf Server und Client identisch
 * sein, und zwar in genau derselben Reihenfolge der Zuege.
 */
export class SeededRandom {
  private state: number;

  constructor(public readonly seed: number) {
    this.state = seed >>> 0;
  }

  /** Gleichverteilt in [0, 1). */
  public next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Ganzzahl in [0, maxExclusive). */
  public int(maxExclusive: number): number {
    return Math.floor(this.next() * Math.max(1, maxExclusive));
  }

  public chance(probability: number): boolean {
    return this.next() < probability;
  }

  public pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new Error('SeededRandom.pick: leere Liste');
    return items[this.int(items.length)]!;
  }

  /** Unabhaengiger Teilgenerator - Reihenfolge in einem Sektor beeinflusst den naechsten nicht. */
  public fork(salt: number): SeededRandom {
    return new SeededRandom(hashSeed(this.seed, salt));
  }
}

/** Seed normalisieren: endlich, ganzzahlig, uint32, nie 0. */
export function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) return 1;
  const value = Math.floor(Math.abs(seed)) >>> 0;
  return value === 0 ? 1 : value;
}

/** Neuer Seed fuer eine Runde (Server). */
export function randomMapSeed(): number {
  return normalizeSeed(Math.floor(Math.random() * 0xffffffff));
}

// --- Platzierung ----------------------------------------------------------

interface Placement {
  readonly x: number;
  readonly z: number;
  /** Drehung in Grad (Vielfache von 90) */
  readonly rotY: number;
}

/** Lokale Koordinaten eines Bauwerks in die Welt drehen. */
function at(placement: Placement, localX: number, localZ: number): { x: number; z: number } {
  return localToWorld(placement, placement.rotY, localX, localZ);
}

/** Box in lokalen Koordinaten eintragen. */
function boxAt(
  draft: MapDraft,
  placement: Placement,
  id: string,
  surface: ArenaBox['surface'],
  role: ArenaBox['role'],
  localX: number,
  y: number,
  localZ: number,
  hx: number,
  hy: number,
  hz: number,
  rotX = 0
): ArenaBox {
  const world = at(placement, localX, localZ);
  return draft.box(id, surface, role, [world.x, y, world.z], [hx, hy, hz], rotX, placement.rotY);
}

/** Rampe in lokalen Koordinaten (Fuss -> Auflage). */
function rampAt(
  draft: MapDraft,
  placement: Placement,
  id: string,
  surface: ArenaBox['surface'],
  fromLocal: { x: number; z: number; y: number },
  toLocal: { x: number; z: number; y: number },
  width: number
): ArenaBox {
  const from = at(placement, fromLocal.x, fromLocal.z);
  const to = at(placement, toLocal.x, toLocal.z);
  return draft.ramp(
    id,
    surface,
    { x: from.x, y: fromLocal.y, z: from.z },
    { x: to.x, y: toLocal.y, z: to.z },
    width
  );
}

// --- Kern (Mitte) ---------------------------------------------------------

/**
 * Zentraler Wachturm: Deck auf 5 m (14 x 14), Spitze auf 8 m (6 x 6),
 * Tunnel-Durchgang darunter, zwei Bruecken zu den Seitenplattformen.
 */
function buildCore(draft: MapDraft): void {
  const deckTop = MAP_HEIGHTS.towerDeck;
  const summitTop = MAP_HEIGHTS.towerSummit;
  const slab = 0.5;
  const deckHalf = 7;
  const summitHalf = 3;

  draft.landmark('tower', 0, 0, 20, 'Zentraler Wachturm');

  draft.box('tower-deck', 'concrete', 'solid', [0, deckTop - slab / 2, 0], [deckHalf, slab / 2, deckHalf]);
  draft.deck(deckTop, { minX: -deckHalf, maxX: deckHalf, minZ: -deckHalf, maxZ: deckHalf });

  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      draft.box(
        `tower-leg-${sx > 0 ? 'e' : 'w'}${sz > 0 ? 'n' : 's'}`,
        'concrete',
        'solid',
        [5.9 * sx, (deckTop - slab) / 2, 5.9 * sz],
        [0.45, (deckTop - slab) / 2, 0.45]
      );
    }
  }

  // Tunnel-Durchgang in X-Richtung unter dem Deck
  for (const sgn of [-1, 1] as const) {
    draft.box(
      `tower-tunnel-wall-${sgn > 0 ? 'n' : 's'}`,
      'concrete',
      'solid',
      [0, 0.7, 2.8 * sgn],
      [deckHalf, 0.7, 0.15]
    );
    for (const x of [-3.8, 3.8] as const) {
      draft.box(
        `tower-pillar-${x}-${sgn}`,
        'concrete',
        'solid',
        [x, (deckTop - slab) / 2, 2.45 * sgn],
        [0.2, (deckTop - slab) / 2, 0.2]
      );
    }
  }

  // Deckung auf dem Deck, links und rechts des Aufstiegs
  for (const sgn of [-1, 1] as const) {
    draft.box(`tower-cover-${sgn}`, 'metal', 'solid', [4.4 * sgn, deckTop + 0.5, 0], [0.25, 0.5, 1.8]);
  }

  // Goldkanten (Bloom) markieren die Etagen
  for (const sgn of [-1, 1] as const) {
    draft.box(`tower-trim-x-${sgn}`, 'gold', 'decor', [deckHalf * sgn, deckTop + 0.07, 0], [0.12, 0.07, deckHalf]);
    draft.box(`tower-trim-z-${sgn}`, 'gold', 'decor', [0, deckTop + 0.07, deckHalf * sgn], [deckHalf, 0.07, 0.12]);
  }

  // Spitze mit vier Pfosten und zwei Rampen
  draft.box('tower-summit', 'concrete', 'solid', [0, summitTop - slab / 2, 0], [summitHalf, slab / 2, summitHalf]);
  draft.deck(summitTop, { minX: -summitHalf, maxX: summitHalf, minZ: -summitHalf, maxZ: summitHalf });

  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      draft.box(
        `tower-summit-post-${sx > 0 ? 'e' : 'w'}${sz > 0 ? 'n' : 's'}`,
        'metal',
        'solid',
        [2.3 * sx, (deckTop + summitTop - slab) / 2, 2.3 * sz],
        [0.14, (summitTop - slab - deckTop) / 2, 0.14]
      );
    }
  }

  draft.ramp('tower-ramp-top-n', 'metal', { x: 0, z: 6.9, y: deckTop }, { x: 0, z: summitHalf, y: summitTop }, 3.4);
  draft.ramp('tower-ramp-top-s', 'metal', { x: 0, z: -6.9, y: deckTop }, { x: 0, z: -summitHalf, y: summitTop }, 3.4);

  // Vier diagonale Rampen vom Boden aufs Deck (33 Grad, begehbar)
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      draft.ramp(
        `tower-ramp-${sx > 0 ? 'e' : 'w'}${sz > 0 ? 'n' : 's'}`,
        'metal',
        { x: 12.4 * sx, y: 0, z: 12.4 * sz },
        { x: 7 * sx, y: deckTop, z: 7 * sz },
        4
      );
    }
  }

  // Seitenplattformen, je eine Bruecke zum Turmdeck
  for (const sgn of [-1, 1] as const) {
    const side = sgn > 0 ? 'e' : 'w';
    const px = 17.5 * sgn;

    draft.box(`platform-${side}`, 'concrete', 'solid', [px, deckTop - slab / 2, 0], [3.5, slab / 2, 3.5]);
    draft.deck(deckTop, { minX: px - 3.5, maxX: px + 3.5, minZ: -3.5, maxZ: 3.5 });

    for (const ox of [-2.9, 2.9] as const) {
      for (const oz of [-2.9, 2.9] as const) {
        draft.box(
          `platform-leg-${side}-${ox}-${oz}`,
          'concrete',
          'solid',
          [px + ox, (deckTop - slab) / 2, oz],
          [0.35, (deckTop - slab) / 2, 0.35]
        );
      }
    }

    draft.box(`platform-rail-out-${side}`, 'metal', 'solid', [px + 3.35 * sgn, deckTop + 0.5, 0], [0.15, 0.5, 3.5]);
    for (const oz of [-1, 1] as const) {
      draft.box(`platform-rail-${side}-${oz}`, 'metal', 'solid', [px, deckTop + 0.5, 3.35 * oz], [3.5, 0.5, 0.15]);
    }

    const from = 7 * sgn;
    const to = 14 * sgn;
    const center = (from + to) / 2;
    const halfLength = Math.abs(to - from) / 2;

    draft.box(`bridge-core-${side}`, 'metal', 'solid', [center, deckTop - slab / 2, 0], [halfLength, slab / 2, 2]);
    draft.deck(deckTop, {
      minX: Math.min(from, to),
      maxX: Math.max(from, to),
      minZ: -2,
      maxZ: 2,
    });

    for (const oz of [-1, 1] as const) {
      draft.box(
        `bridge-core-rail-${side}-${oz}`,
        'metal',
        'solid',
        [center, deckTop + 0.55, 2.1 * oz],
        [halfLength, 0.55, 0.1]
      );
    }

    draft.landmark('bridge', center, 0, 8, 'Erhoehte Bruecke');
    draft.loot(
      px + 1.4 * sgn,
      deckTop,
      0,
      sgn > 0 ? 'sniper' : 'minigun',
      sgn > 0 ? 'Ostplattform' : 'Westplattform'
    );
  }

  // Goldene Truhe oben, versteckte Truhe im Tunnel, Rakete auf dem Deck
  draft.chest('chest-golden', 0, summitTop, 0, 0, 'golden', 'Ganz oben auf dem Wachturm');
  draft.chest('chest-tunnel', 2.6, 0, 0, Math.PI / 2, 'normal', 'Im Tunnel unter dem Wachturm');
  draft.loot(-4.8, deckTop, 3.4, 'rocket', 'Turmdeck');
}

// --- Bausteine der Aussensektoren -----------------------------------------

/** Kleines Bunker-Haus: drei Waende, eine Tuer, begehbares Dach. */
function buildBunker(draft: MapDraft, placement: Placement): void {
  const wallHeight = 3;
  const roofTop = MAP_HEIGHTS.bunkerRoof;
  const tag = draft.nextId('bunker');

  draft.landmark('bunker', placement.x, placement.z, 13, 'Bunker-Haus');

  // Nordwand mit Tuer (Luecke 2,6 m in der Mitte)
  boxAt(draft, placement, `${tag}-wall-n-a`, 'concrete', 'solid', -2.65, wallHeight / 2, 4, 1.35, wallHeight / 2, 0.2);
  boxAt(draft, placement, `${tag}-wall-n-b`, 'concrete', 'solid', 2.65, wallHeight / 2, 4, 1.35, wallHeight / 2, 0.2);
  boxAt(draft, placement, `${tag}-wall-s`, 'concrete', 'solid', 0, wallHeight / 2, -4, 4, wallHeight / 2, 0.2);
  boxAt(draft, placement, `${tag}-wall-e`, 'concrete', 'solid', 4, wallHeight / 2, 0, 0.2, wallHeight / 2, 3.8);
  boxAt(draft, placement, `${tag}-wall-w`, 'concrete', 'solid', -4, wallHeight / 2, 0, 0.2, wallHeight / 2, 3.8);

  const roof = boxAt(draft, placement, `${tag}-roof`, 'concrete', 'solid', 0, roofTop - 0.2, 0, 4.3, 0.2, 4.3);
  draft.deck(roofTop, boxFootprint(roof));

  // Rampe aufs Dach (26 Grad)
  rampAt(
    draft,
    placement,
    `${tag}-roof-ramp`,
    'metal',
    { x: 10.8, z: 0, y: 0 },
    { x: 4.3, z: 0, y: roofTop },
    3
  );

  const inside = at(placement, 0, -1.4);
  draft.chest(
    `${tag}-chest`,
    round(inside.x),
    0,
    round(inside.z),
    placement.rotY * (Math.PI / 180),
    'normal',
    'Im Bunker'
  );
}

/** Ueberdachter Tunnel-Durchgang: unten durch, oben drueber. */
function buildTunnel(draft: MapDraft, placement: Placement): void {
  const roofTop = MAP_HEIGHTS.tunnelRoof;
  const tag = draft.nextId('tunnel');

  draft.landmark('tunnel', placement.x, placement.z, 13, 'Tunnel-Durchgang');

  for (const sgn of [-1, 1] as const) {
    boxAt(draft, placement, `${tag}-wall-${sgn > 0 ? 'n' : 's'}`, 'concrete', 'solid', 0, 1.25, 3 * sgn, 8, 1.25, 0.2);
  }

  const roof = boxAt(draft, placement, `${tag}-roof`, 'concrete', 'solid', 0, roofTop - 0.25, 0, 8, 0.25, 3.2);
  draft.deck(roofTop, boxFootprint(roof));

  // Zwei Rampen von aussen auf das Dach (25 Grad)
  for (const sgn of [-1, 1] as const) {
    rampAt(
      draft,
      placement,
      `${tag}-roof-ramp-${sgn > 0 ? 'n' : 's'}`,
      'metal',
      { x: 0, z: 9.6 * sgn, y: 0 },
      { x: 0, z: 3.2 * sgn, y: roofTop },
      3.4
    );
  }

  const inside = at(placement, 2.4, 0);
  draft.chest(
    `${tag}-chest`,
    round(inside.x),
    0,
    round(inside.z),
    placement.rotY * (Math.PI / 180) + Math.PI / 2,
    'normal',
    'Im Tunnel-Durchgang'
  );
}

/** Erhoehte Bruecke: Deck auf 4,2 m, Rampen an beiden Enden, Waffe oben. */
function buildBridge(draft: MapDraft, placement: Placement, weaponId: WeaponId): void {
  const deckTop = MAP_HEIGHTS.bridge;
  const tag = draft.nextId('bridge');

  draft.landmark('bridge', placement.x, placement.z, 14, 'Erhoehte Bruecke');

  const deck = boxAt(draft, placement, `${tag}-deck`, 'metal', 'solid', 0, deckTop - 0.25, 0, 8, 0.25, 2.25);
  draft.deck(deckTop, boxFootprint(deck));

  for (const sgn of [-1, 1] as const) {
    boxAt(draft, placement, `${tag}-rail-${sgn > 0 ? 'n' : 's'}`, 'metal', 'solid', 0, deckTop + 0.5, 2.35 * sgn, 8, 0.5, 0.1);
    boxAt(draft, placement, `${tag}-post-${sgn > 0 ? 'e' : 'w'}`, 'concrete', 'solid', 3.5 * sgn, (deckTop - 0.5) / 2, 0, 0.45, (deckTop - 0.5) / 2, 0.45);
    rampAt(
      draft,
      placement,
      `${tag}-ramp-${sgn > 0 ? 'e' : 'w'}`,
      'metal',
      { x: 13.5 * sgn, z: 0, y: 0 },
      { x: 8 * sgn, z: 0, y: deckTop },
      4
    );
  }

  const top = at(placement, 0, 0);
  draft.loot(round(top.x), deckTop, round(top.z), weaponId, 'Bruecke');
}

/** Wachposten: kleine Plattform auf 6,2 m mit Rampe - Sniper-Position. */
function buildWatchpost(draft: MapDraft, placement: Placement): void {
  const top = MAP_HEIGHTS.watchpost;
  const tag = draft.nextId('post');

  draft.landmark('watchpost', placement.x, placement.z, 12, 'Wachposten');

  const deck = boxAt(draft, placement, `${tag}-deck`, 'metal', 'solid', 0, top - 0.25, 0, 3, 0.25, 3);
  draft.deck(top, boxFootprint(deck));

  for (const ox of [-2.4, 2.4] as const) {
    for (const oz of [-2.4, 2.4] as const) {
      boxAt(draft, placement, `${tag}-leg-${ox}-${oz}`, 'concrete', 'solid', ox, (top - 0.5) / 2, oz, 0.22, (top - 0.5) / 2, 0.22);
    }
  }

  // Gelaender an drei Seiten, die vierte Seite ist der Rampenaufgang
  boxAt(draft, placement, `${tag}-rail-w`, 'metal', 'solid', -2.9, top + 0.5, 0, 0.12, 0.5, 3);
  for (const oz of [-1, 1] as const) {
    boxAt(draft, placement, `${tag}-rail-${oz > 0 ? 'n' : 's'}`, 'metal', 'solid', 0, top + 0.5, 2.9 * oz, 3, 0.5, 0.12);
  }

  rampAt(
    draft,
    placement,
    `${tag}-ramp`,
    'metal',
    { x: 11, z: 0, y: 0 },
    { x: 3, z: 0, y: top },
    3.2
  );
}

// --- Deckungsgruppen ------------------------------------------------------

type CoverKind = 'rocks' | 'trees' | 'containers' | 'crates' | 'barrels';

const COVER_KINDS: readonly CoverKind[] = ['rocks', 'trees', 'containers', 'crates', 'barrels'];

/**
 * Eine Deckungsgruppe: drei bis vier Props um einen Mittelpunkt.
 * Felsbrocken, Baumgruppen, Container, Kistenstapel oder Fassreihen.
 */
function buildCoverGroup(
  draft: MapDraft,
  random: SeededRandom,
  center: { x: number; z: number },
  kind: CoverKind
): boolean {
  let placed = 0;

  const scatter = (minDistance: number, maxDistance: number): { x: number; z: number } => {
    const angle = random.range(0, Math.PI * 2);
    const distance = random.range(minDistance, maxDistance);
    return { x: center.x + Math.cos(angle) * distance, z: center.z + Math.sin(angle) * distance };
  };

  if (kind === 'rocks') {
    const count = 3 + random.int(2);
    for (let index = 0; index < count; index += 1) {
      const spot = scatter(2.2, 4.6);
      const placedOk = draft.tryProp({
        kind: 'rock',
        x: round(spot.x),
        z: round(spot.z),
        sx: round(random.range(1.8, 3.2)),
        sy: round(random.range(1.1, 2.1)),
        sz: round(random.range(1.8, 3.2)),
        rotY: round(random.range(0, 360), 1),
      });
      if (placedOk) placed += 1;
    }
    return placed >= 2;
  }

  if (kind === 'trees') {
    const count = 3 + random.int(2);
    for (let index = 0; index < count; index += 1) {
      const spot = scatter(1.6, 3.8);
      const placedOk = draft.tryProp({
        kind: 'tree',
        x: round(spot.x),
        z: round(spot.z),
        sx: round(random.range(0.55, 0.9)),
        sy: round(random.range(4.2, 6.4)),
        sz: round(random.range(0.55, 0.9)),
        rotY: round(random.range(0, 360), 1),
      });
      if (placedOk) placed += 1;
    }
    // Ein paar Buesche dazwischen - reine Deko, keine Kollision
    for (let index = 0; index < 2; index += 1) {
      const spot = scatter(1.2, 3.2);
      draft.tryProp({
        kind: 'bush',
        x: round(spot.x),
        z: round(spot.z),
        sx: round(random.range(1.1, 1.9)),
        sy: round(random.range(0.8, 1.3)),
        sz: round(random.range(1.1, 1.9)),
        rotY: round(random.range(0, 360), 1),
      });
    }
    return placed >= 2;
  }

  if (kind === 'containers') {
    const count = 2 + random.int(2);
    for (let index = 0; index < count; index += 1) {
      const spot = scatter(5.4, 7.4);
      const placedOk = draft.tryProp({
        kind: 'container',
        x: round(spot.x),
        z: round(spot.z),
        sx: 5.2,
        sy: 2.6,
        sz: 2.5,
        rotY: random.int(2) * 90,
      });
      if (placedOk) placed += 1;
    }
    return placed >= 2;
  }

  if (kind === 'crates') {
    const count = 3 + random.int(2);
    for (let index = 0; index < count; index += 1) {
      const spot = scatter(2.6, 4.4);
      const placedOk = draft.tryProp({
        kind: 'crate',
        x: round(spot.x),
        z: round(spot.z),
        sx: 2.2,
        sy: 2,
        sz: 2.2,
        rotY: random.int(4) * 90,
      });
      if (placedOk) placed += 1;
    }
    return placed >= 2;
  }

  const count = 3 + random.int(3);
  for (let index = 0; index < count; index += 1) {
    const spot = scatter(1.2, 3);
    const placedOk = draft.tryProp({
      kind: 'barrel',
      x: round(spot.x),
      z: round(spot.z),
      sx: 1,
      sy: 1.4,
      sz: 1,
      rotY: round(random.range(0, 360), 1),
    });
    if (placedOk) placed += 1;
  }
  return placed >= 2;
}

// --- Sektoren -------------------------------------------------------------

/** Mittelpunkte der acht Aussensektoren (3 x 3 Raster ohne Kern). */
const SECTOR_CENTERS: readonly { x: number; z: number }[] = [
  { x: -40, z: -40 },
  { x: -40, z: 0 },
  { x: -40, z: 40 },
  { x: 0, z: -40 },
  { x: 0, z: 40 },
  { x: 40, z: -40 },
  { x: 40, z: 0 },
  { x: 40, z: 40 },
];

const LANDMARK_ORDER: readonly MapLandmarkKind[] = ['bunker', 'tunnel', 'bridge', 'watchpost'];
const SECTOR_WEAPONS: readonly WeaponId[] = ['sniper', 'minigun', 'rocket', 'lmg'];

// --- Oeffentliche Schnittstelle ------------------------------------------

/**
 * Baut die komplette Arena fuer einen Seed.
 *
 * Gleicher Seed + gleicher Code = gleiche Karte. Die Reihenfolge der Zuege ist
 * deshalb fest: Laufwege, Kern, Sektoren, Deckung, Startpunkte.
 */
export function generateArenaMap(mapSeed: number): ArenaMap {
  const seed = normalizeSeed(mapSeed);
  const random = new SeededRandom(seed);
  const draft = new MapDraft(seed);

  draft.setLanes(defaultLanes());
  buildCore(draft);

  const offset = random.int(LANDMARK_ORDER.length);

  SECTOR_CENTERS.forEach((center, index) => {
    const kind = LANDMARK_ORDER[(index + offset) % LANDMARK_ORDER.length]!;
    const placement: Placement = { x: center.x, z: center.z, rotY: (index % 4) * 90 };
    const sectorRandom = random.fork(100 + index);

    switch (kind) {
      case 'bunker':
        buildBunker(draft, placement);
        break;
      case 'tunnel':
        buildTunnel(draft, placement);
        break;
      case 'bridge':
        buildBridge(draft, placement, SECTOR_WEAPONS[index % SECTOR_WEAPONS.length]!);
        break;
      default:
        buildWatchpost(draft, placement);
        break;
    }

    // Zwei Deckungsgruppen pro Sektor. Die Plaetze werden gewuerfelt und dann
    // gegen Laufwege, Bauwerk und Arena-Rand geprueft - so landet die Deckung
    // im freien Rahmen des Sektors, egal wie das Bauwerk gedreht steht.
    const candidates: { x: number; z: number }[] = [];
    for (let slot = 0; slot < 16; slot += 1) {
      const angle = sectorRandom.range(0, Math.PI * 2);
      const distance = sectorRandom.range(11.5, 16.5);
      candidates.push(
        localToWorld(center, 0, Math.cos(angle) * distance, Math.sin(angle) * distance)
      );
    }

    let groups = 0;
    for (const point of candidates) {
      if (groups >= 3) break;
      const coverKind = sectorRandom.pick(COVER_KINDS);
      if (buildCoverGroup(draft, random.fork(300 + index * 10 + groups), point, coverKind)) {
        groups += 1;
      }
    }
  });

  const { players, bots } = draft.placeSpawns(random.fork(900));
  return draft.build(players, bots);
}

/** Kurzbeschreibung fuer das Server-Log. */
export function describeMap(map: ArenaMap): string {
  const counts = new Map<string, number>();
  for (const landmark of map.landmarks) {
    counts.set(landmark.kind, (counts.get(landmark.kind) ?? 0) + 1);
  }
  const summary = [...counts.entries()].map(([kind, count]) => `${count}x ${kind}`).join(', ');

  return (
    `Seed ${map.seed}: ${map.halfSize * 2} x ${map.halfSize * 2} m, ` +
    `${map.boxes.length} Bauwerk-Boxen, ${map.props.length} Props, ` +
    `${map.chests.length} Truhen, ${map.spawnPoints.length} Startpunkte (${summary})`
  );
}

// --- Physik ---------------------------------------------------------------

/**
 * Baut Landschaft, Kisten, Bauwerke und Deckungs-Props in eine Physikwelt.
 *
 * Server und Client rufen dieselbe Funktion auf - die statischen Collider
 * koennen dadurch nicht auseinander laufen. Props mit `kind: 'crate'` liegen
 * schon in `map.crates` und werden nur einmal eingetragen.
 *
 * Statt des flachen Arena-Bodens kommt das **Heightfield** aus dem
 * `TerrainGenerator`. Ohne eigenen Parameter baut die Funktion es aus der
 * Karte selbst - dieselben Hoehen, die auch der Client zeichnet.
 * Kisten und Props setzen auf der Gelaendehoehe ihres Standorts auf.
 */
export function buildMapPhysics(
  physics: PhysicsWorld,
  map: ArenaMap,
  terrain: TerrainGenerator = TerrainGenerator.fromMap(map),
  /**
   * Landschaft als globales Heightfield eintragen.
   *
   * Der Server braucht es (eine Welt, alle Spieler). Der Client laesst es aus:
   * dort baut `ChunkManager` pro geladenem Chunk ein eigenes Heightfield.
   */
  includeTerrain = true
): number {
  if (includeTerrain) physics.addTerrain(terrain);
  let count = includeTerrain ? 1 : 0;

  for (const crate of map.crates) {
    physics.addCrate({ ...crate, y: crate.y + terrain.getHeightAt(crate.x, crate.z) });
    count += 1;
  }

  for (const item of map.boxes) {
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
    count += 1;
  }

  for (const prop of map.props) {
    if (!prop.solid || prop.kind === 'crate') continue;
    physics.addBox({
      x: prop.x,
      y: prop.y + terrain.getHeightAt(prop.x, prop.z),
      z: prop.z,
      halfX: prop.sx / 2,
      halfY: prop.sy / 2,
      halfZ: prop.sz / 2,
      rotationYDeg: prop.rotY,
      kind: 'arena',
    });
    count += 1;
  }

  return count;
}

/** Truhen als statische Koerper (Treffer mit `kind = 'crate'` oeffnen sie). */
export function buildMapChests(physics: PhysicsWorld, map: ArenaMap): number {
  for (const chest of map.chests) {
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
  return map.chests.length;
}

/** Startpunkt fuer einen Index (Menschen und Bots haben getrennte Listen). */
export function spawnFor(map: ArenaMap, index: number, bots = false): SpawnPoint {
  const list = bots ? map.botSpawns : map.spawnPoints;
  if (list.length === 0) return { x: 0, z: 0 };
  return list[index % list.length]!;
}
