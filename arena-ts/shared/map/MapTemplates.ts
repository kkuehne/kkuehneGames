/**
 * MapTemplates - Baukasten fuer die seed-basierte 120-m-Arena.
 *
 * Der Generator (`MapGenerator.ts`) setzt die Karte aus diesen Bausteinen
 * zusammen. Alles, was hier steht, ist reine Datenbeschreibung: Server (Rapier)
 * und Client (Three.js) bauen ihre Welt aus **derselben** `ArenaMap` - die
 * statischen Collider koennen dadurch nicht auseinander laufen.
 *
 * Drei Sorten Bauteile:
 *
 * 1. `ArenaBox` - Bauwerke (Turm, Bruecken, Bunker, Tunnel). Eigene Meshes,
 *    eigene Collider, exakte Masse.
 * 2. `MapProp` - wiederkehrende Deckung und Deko (Felsen, Baeume, Kisten,
 *    Container). Wird im Client als `THREE.InstancedMesh` gezeichnet - ein
 *    Draw-Call fuer alle Felsen, einer fuer alle Baumkronen usw.
 * 3. `MapLane` - die garantierten Laufwege. Dort steht **kein** Prop; das
 *    prueft `scripts/world.test.ts` ueber das NavGrid nach.
 *
 * Alle Masse sind Meter. `y` ist immer der **Mittelpunkt** einer Box.
 */

import { type CrateDefinition, type SpawnPoint } from '../config/GameConfig';
import type {
  ArenaBox,
  ArenaChestAnchor,
  ArenaLootAnchor,
  ArenaNavDeck,
  ArenaNavRamp,
  ArenaRect,
  ArenaRole,
  ArenaSurface,
} from './ArenaLayout';
import type { WeaponId } from '../weapons/WeaponTypes';
import { LOOT } from '../loot/LootTypes';

// --- Eckdaten -------------------------------------------------------------

export const MAP = {
  /**
   * Halbe Kantenlaenge der 120-m-Werkzeugkarte.
   *
   * Bewusst eine eigene Zahl und nicht `WORLD.halfSize`: die gespielte offene
   * Welt ist 480 x 480 m (`shared/world/WorldGenerator.ts`). Der Werkzeug-
   * generator (`MapGenerator.ts`) und seine Tests bleiben bei 120 m.
   */
  halfSize: 60,
  get size(): number {
    return this.halfSize * 2;
  },
  /** Kantenlaenge eines Sektors (4 x 4 Sektoren) */
  sector: 40,
  /** Breite der garantierten Laufwege (volle Breite in Metern) */
  laneWidth: 5,
  /** Bis hierher duerfen Props stehen - aussen bleibt ein Laufband frei */
  rim: 56,
  /** So weit muss ein Startpunkt von jedem Prop/Bauwerk weg sein */
  spawnClearance: 3.2,
} as const;

/** Standhoehen der Bauwerke. */
export const MAP_HEIGHTS = {
  towerDeck: 5,
  towerSummit: 8,
  platform: 5,
  bridge: 4.2,
  bunkerRoof: 3.2,
  tunnelRoof: 3,
  watchpost: 6.2,
} as const;

/** Wiederkehrende Deckungs- und Deko-Elemente. */
export type MapPropKind = 'tree' | 'rock' | 'bush' | 'crate' | 'container' | 'barrel';

/** Eine Instanz eines Props: Position, Masse, Drehung. */
export interface MapProp {
  readonly id: string;
  readonly kind: MapPropKind;
  /** Mittelpunkt */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Volle Kantenlaengen */
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  /** Drehung um Y in Grad */
  readonly rotY: number;
  /** traegt Kollision und blockiert die Wegfindung */
  readonly solid: boolean;
  readonly surface: ArenaSurface;
}

/** Ein garantierter Laufweg (Rechteck in der XZ-Ebene). */
export interface MapLane {
  readonly id: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export type MapLandmarkKind =
  | 'tower'
  | 'bridge'
  | 'tunnel'
  | 'bunker'
  | 'watchpost'
  | 'fortress'
  | 'rock-arch' | 'treehouse';

/** Markantes Bauwerk - fuer Minimap-Symbole und Doku. */
export interface MapLandmark {
  readonly id: string;
  readonly kind: MapLandmarkKind;
  readonly x: number;
  readonly z: number;
  /** ungefaehrer Radius der Grundflaeche */
  readonly radius: number;
  readonly label: string;
  /** Standhoehe (Plateaus, Tunnel) - fehlt bei Gelaende-Landmarken */
  readonly y?: number;
}

/**
 * Eine fest gesetzte Pflanze auf einem Plateau.
 *
 * Der normale `FoliageGenerator` streut nur auf der Landschaft; Palmen,
 * Felsen und Blumen auf den Rasenflaechen der Plateaus wuerden dort ins Leere
 * greifen. Diese Liste traegt ihre Standhoehe absolut und wird von
 * `generateFoliage()` unveraendert uebernommen - Server und Client bekommen
 * dadurch dieselben Instanzen und dieselben Collider.
 */
export type PlantKind = 'palm' | 'rock' | 'flower';

export interface ArenaPlant {
  readonly id: string;
  readonly kind: PlantKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
  readonly rotY: number;
  /** Bluetenfarbe (nur `flower`) */
  readonly color?: number;
}

/** Die komplette Karte, aus der Server und Client ihre Welt bauen. */
export interface ArenaMap {
  readonly seed: number;
  readonly halfSize: number;
  readonly boxes: readonly ArenaBox[];
  readonly props: readonly MapProp[];
  readonly plants: readonly ArenaPlant[];
  readonly crates: readonly CrateDefinition[];
  readonly decks: readonly ArenaNavDeck[];
  readonly ramps: readonly ArenaNavRamp[];
  readonly blockers: readonly ArenaRect[];
  readonly spawnPoints: readonly SpawnPoint[];
  readonly botSpawns: readonly SpawnPoint[];
  readonly chests: readonly ArenaChestAnchor[];
  readonly lootSpawns: readonly ArenaLootAnchor[];
  readonly landmarks: readonly MapLandmark[];
  readonly lanes: readonly MapLane[];
}

/** Oberflaechen je Prop-Art (Textur im Client). */
const PROP_SURFACE: Readonly<Record<MapPropKind, ArenaSurface>> = {
  tree: 'wood',
  rock: 'concrete',
  bush: 'wood',
  crate: 'wood',
  container: 'metal',
  barrel: 'metal',
};

const CRATE_COLOR = 0x8a6a44;

// --- Hilfsgeometrie -------------------------------------------------------

const DEG = Math.PI / 180;

/** Punkt in einem gedrehten lokalen System (Drehung um Y, wie Three.js). */
export function localToWorld(
  origin: { x: number; z: number },
  rotationYDeg: number,
  localX: number,
  localZ: number
): { x: number; z: number } {
  const angle = rotationYDeg * DEG;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: origin.x + localX * cos + localZ * sin,
    z: origin.z - localX * sin + localZ * cos,
  };
}

/** Punkt-in-Rechteck mit Sicherheitsabstand. */
function nearRect(x: number, z: number, rect: ArenaRect, margin: number): boolean {
  return (
    x > rect.minX - margin &&
    x < rect.maxX + margin &&
    z > rect.minZ - margin &&
    z < rect.maxZ + margin
  );
}

/** Umkreisradius einer Grundflaeche (konservativ, auch bei Drehung). */
function circumradius(sx: number, sz: number): number {
  return Math.hypot(sx, sz) / 2;
}

/** Grundflaeche einer Box als achsenparalleles Rechteck (Drehung beruecksichtigt). */
export function boxFootprint(item: ArenaBox): ArenaRect {
  const angle = item.rotY * DEG;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const extentX = item.hx * cos + item.hz * sin;
  const extentZ = item.hx * sin + item.hz * cos;
  return {
    minX: item.x - extentX,
    maxX: item.x + extentX,
    minZ: item.z - extentZ,
    maxZ: item.z + extentZ,
  };
}

// --- Entwurf (Draft) ------------------------------------------------------

/**
 * Sammelt Bauwerke, Props, Decks und Anker und prueft dabei die Regeln:
 * nicht ausserhalb der Arena, nicht in einem Laufweg, nicht in einem anderen
 * Bauwerk, nicht zu nah an einem Startpunkt.
 */
export interface MapBounds {
  /** Halbe Kantenlaenge der Karte in Metern */
  halfSize: number;
  /** Bis hierher duerfen Props stehen */
  rim: number;
  /** Mindestabstand zwischen Startpunkt und Hindernis */
  spawnClearance: number;
}

const DEFAULT_BOUNDS: MapBounds = {
  halfSize: MAP.halfSize,
  rim: MAP.rim,
  spawnClearance: MAP.spawnClearance,
};

export class MapDraft {
  public readonly boxes: ArenaBox[] = [];
  public readonly props: MapProp[] = [];
  public readonly plants: ArenaPlant[] = [];
  public readonly landmarks: MapLandmark[] = [];
  public readonly chests: ArenaChestAnchor[] = [];
  public readonly lootSpawns: ArenaLootAnchor[] = [];
  public readonly bounds: MapBounds;

  private readonly navRamps: ArenaNavRamp[] = [];
  private readonly deckRects = new Map<number, ArenaRect[]>();
  private readonly navDeckHeights = new Set<number>();
  private lanes: readonly MapLane[] = [];
  private spawns: readonly SpawnPoint[] = [];
  private counter = 0;

  constructor(public readonly seed: number, bounds: Partial<MapBounds> = {}) {
    this.bounds = { ...DEFAULT_BOUNDS, ...bounds };
  }

  /** Startpunkte vorab reservieren (offene Welt: Plaetze stehen vorher fest). */
  public reserveSpawns(points: readonly SpawnPoint[]): void {
    this.spawns = points;
  }

  public nextId(prefix: string): string {
    this.counter += 1;
    return `${prefix}-${this.counter}`;
  }

  public setLanes(lanes: readonly MapLane[]): void {
    this.lanes = lanes;
  }

  /** Markantes Bauwerk eintragen (Minimap + Doku). */
  public landmark(
    kind: MapLandmarkKind,
    x: number,
    z: number,
    radius: number,
    label: string,
    y?: number
  ): void {
    this.landmarks.push({
      id: this.nextId(`lm-${kind}`),
      kind,
      x,
      z,
      radius,
      label,
      ...(y === undefined ? {} : { y }),
    });
  }

  /** Box eintragen (Bauwerk, Wand, Dach, Rampe). */
  public box(
    id: string,
    surface: ArenaSurface,
    role: ArenaRole,
    center: readonly [number, number, number],
    half: readonly [number, number, number],
    rotX = 0,
    rotY = 0
  ): ArenaBox {
    const entry: ArenaBox = {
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
    this.boxes.push(entry);
    return entry;
  }

  /**
   * Begehbare Schraege von `from` (Fuss) nach `to` (Auflage) - dieselbe
   * Rechnung wie in `ArenaLayout.ramp()`, damit Rapiers Character-Controller
   * sie genau wie eine gebaute Rampe ersteigt.
   */
  public ramp(
    id: string,
    surface: ArenaSurface,
    from: { x: number; y: number; z: number },
    to: { x: number; y: number; z: number },
    width: number,
    thickness = 0.35,
    nav = false
  ): ArenaBox {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const run = Math.hypot(dx, dz);
    const rise = to.y - from.y;
    const length = Math.hypot(run, rise);
    const tilt = -Math.atan2(rise, run);
    const yaw = Math.atan2(dx, dz);

    this.navRamps.push({
      id,
      // NavGrid leitet die Ebenen aus den Hoehen ab; die Felder bleiben fuer
      // Werkzeuge gefuellt, die nur die Liste lesen.
      lowLayer: 0,
      highLayer: 1,
      low: { x: from.x, y: from.y, z: from.z },
      high: { x: to.x, y: to.y, z: to.z },
      width,
      nav,
    });

    return this.box(
      id,
      surface,
      'ramp',
      [(from.x + to.x) / 2, (from.y + to.y) / 2 - (thickness / 2) * Math.cos(tilt), (from.z + to.z) / 2],
      [width / 2, thickness / 2, length / 2],
      tilt / DEG,
      yaw / DEG
    );
  }

  /** Begehbare Decksflaeche (eigene Nav-Ebene auf dieser Hoehe). */
  public deck(height: number, rect: ArenaRect, nav = false): void {
    const list = this.deckRects.get(height);
    if (list) list.push(rect);
    else this.deckRects.set(height, [rect]);
    if (nav) this.navDeckHeights.add(height);
  }

  /**
   * Pflanze mit fester Standhoehe eintragen (Rasenflaechen der Plateaus).
   *
   * Anders als `tryProp()` wird hier nicht gegen Decks geprueft - die Pflanze
   * steht ja gerade **auf** dem Deck. Der Aufrufer setzt sie bewusst.
   */
  public plant(spec: {
    kind: PlantKind;
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    rotY?: number;
    color?: number;
  }): void {
    this.plants.push({
      id: this.nextId(`plant-${spec.kind}`),
      kind: spec.kind,
      x: round(spec.x, 2),
      y: round(spec.y, 3),
      z: round(spec.z, 2),
      sx: round(spec.sx, 2),
      sy: round(spec.sy, 2),
      sz: round(spec.sz, 2),
      rotY: round(spec.rotY ?? 0, 1),
      ...(spec.color === undefined ? {} : { color: spec.color }),
    });
  }

  /** Truhe an exakt definierter Stelle. */
  public chest(
    id: string,
    x: number,
    y: number,
    z: number,
    rotY: number,
    tier: 'normal' | 'golden',
    note: string
  ): void {
    this.chests.push({ id, x, y, z, rotY, tier, note });
  }

  /** Fester Waffen-Spawn (hochgelegene Position). */
  public loot(x: number, y: number, z: number, weaponId: WeaponId, note: string): void {
    this.lootSpawns.push({ x, y, z, weaponId, note });
  }

  // --- Prop-Platzierung --------------------------------------------------
  /**
   * Darf hier ein Prop mit diesem Umkreis stehen? Geprueft werden Arena-Rand,
   * Laufwege, Bauwerke, andere Props und die Startpunkte.
   */
  public canPlace(x: number, z: number, ext: number): boolean {
    if (Math.abs(x) + ext > this.bounds.rim) return false;
    if (Math.abs(z) + ext > this.bounds.rim) return false;

    for (const lane of this.lanes) {
      if (nearRect(x, z, lane, ext + 0.4)) return false;
    }

    for (const landmark of this.landmarks) {
      if (Math.hypot(x - landmark.x, z - landmark.z) < landmark.radius + ext + 0.3) return false;
    }

    // Plateau-Rasen ist reserviert: dort stehen die bewusst gesetzten Palmen,
    // Felsen und Blumen. Ein gestreuter Container wuerde sonst auf 6 m Hoehe
    // schweben, weil Streu-Props am Gelaende ausgerichtet werden.
    for (const [height, rects] of this.deckRects) {
      if (!this.navDeckHeights.has(height)) continue;
      for (const rect of rects) {
        if (nearRect(x, z, rect, ext)) return false;
      }
    }

    for (const spawn of this.spawns) {
      if (Math.hypot(x - spawn.x, z - spawn.z) < this.bounds.spawnClearance + ext) return false;
    }

    for (const prop of this.props) {
      const otherExt = circumradius(prop.sx, prop.sz);
      if (Math.hypot(x - prop.x, z - prop.z) < ext + otherExt - 0.7) return false;
    }

    return true;
  }

  /** Prop eintragen, wenn der Platz frei ist. Gibt den Erfolg zurueck. */
  public tryProp(spec: {
    kind: MapPropKind;
    x: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    rotY?: number;
    solid?: boolean;
  }): boolean {
    const ext = circumradius(spec.sx, spec.sz);
    if (!this.canPlace(spec.x, spec.z, ext)) return false;

    this.props.push({
      id: this.nextId(`prop-${spec.kind}`),
      kind: spec.kind,
      x: spec.x,
      y: spec.sy / 2,
      z: spec.z,
      sx: spec.sx,
      sy: spec.sy,
      sz: spec.sz,
      rotY: spec.rotY ?? 0,
      solid: spec.solid ?? spec.kind !== 'bush',
      surface: PROP_SURFACE[spec.kind],
    });
    return true;
  }

  // --- Startpunkte -------------------------------------------------------
  /**
   * Startpunkte auf dem aeusseren Ring. Kandidaten werden deterministisch
   * gestreut und dann nach Freiraum gefiltert - so steht niemand in einem
   * Bunker oder Felsen.
   */
  public placeSpawns(random: { range: (min: number, max: number) => number }): {
    players: SpawnPoint[];
    bots: SpawnPoint[];
  } {
    const candidates: SpawnPoint[] = [];
    const radius = this.bounds.halfSize - 4.5;

    for (let index = 0; index < 48; index += 1) {
      const angle = (index / 48) * Math.PI * 2 + random.range(-0.02, 0.02);
      const distance = radius + random.range(-0.6, 0.6);
      candidates.push({
        // ganze Meter: bleibt im f32-Zustand exakt und ist auf der Karte lesbar
        x: round(Math.cos(angle) * distance, 0),
        z: round(Math.sin(angle) * distance, 0),
      });
    }

    const free = candidates.filter((point) => this.isSpawnClear(point));
    const players = pickSpread(free, 12, 7);
    const remaining = free.filter((point) => !players.includes(point));
    const bots = pickSpread(remaining, 6, 4.5);

    this.spawns = [...players, ...bots];
    return { players, bots };
  }

  private isSpawnClear(point: SpawnPoint): boolean {
    if (
      Math.abs(point.x) > this.bounds.halfSize - 3 ||
      Math.abs(point.z) > this.bounds.halfSize - 3
    ) {
      return false;
    }

    for (const landmark of this.landmarks) {
      if (Math.hypot(point.x - landmark.x, point.z - landmark.z) < landmark.radius + 1.5) return false;
    }

    for (const item of this.boxes) {
      if (item.role === 'decor') continue;
      const top = item.y + item.hy;
      const bottom = item.y - item.hy;
      if (top <= 0.3 || bottom >= 1.9) continue;
      if (nearRect(point.x, point.z, boxFootprint(item), this.bounds.spawnClearance)) return false;
    }

    for (const prop of this.props) {
      if (!prop.solid) continue;
      const ext = circumradius(prop.sx, prop.sz);
      if (Math.hypot(point.x - prop.x, point.z - prop.z) < this.bounds.spawnClearance + ext) {
        return false;
      }
    }

    return true;
  }

  // --- Ergebnis ----------------------------------------------------------
  public build(players: SpawnPoint[], bots: SpawnPoint[]): ArenaMap {
    // Waffen-Abstaende zuerst: feste Spawns untereinander und gegen Truhen
    const weaponSpots = this.resolveWeaponSpots();

    const heights = [...this.deckRects.keys()].sort((a, b) => a - b);
    const decks: ArenaNavDeck[] = heights.map((height, index) => {
      const rects = this.deckRects.get(height) ?? [];
      return {
        layer: index + 1,
        height,
        rects,
        note: `${height.toFixed(1)} m - ${rects.length} Flaechen`,
        nav: this.navDeckHeights.has(height),
      };
    });

    const crates: CrateDefinition[] = this.props
      .filter((prop) => prop.kind === 'crate')
      .map((prop) => ({
        x: prop.x,
        z: prop.z,
        w: prop.sx,
        h: prop.sy,
        d: prop.sz,
        y: prop.y,
        color: CRATE_COLOR,
      }));

    const bandLow = 0.35;
    const bandHigh = 1.9;
    const blockers: ArenaRect[] = [];

    for (const item of this.boxes) {
      if (item.role !== 'solid') continue;
      const top = item.y + item.hy;
      const bottom = item.y - item.hy;
      if (top <= bandLow || bottom >= bandHigh) continue;
      blockers.push(boxFootprint(item));
    }

    for (const prop of this.props) {
      if (!prop.solid || prop.kind === 'crate') continue;
      const top = prop.y + prop.sy / 2;
      const bottom = prop.y - prop.sy / 2;
      if (top <= bandLow || bottom >= bandHigh) continue;
      const ext = circumradius(prop.sx, prop.sz);
      blockers.push({
        minX: prop.x - ext,
        maxX: prop.x + ext,
        minZ: prop.z - ext,
        maxZ: prop.z + ext,
      });
    }

    return {
      seed: this.seed,
      halfSize: this.bounds.halfSize,
      boxes: this.boxes,
      props: this.props,
      plants: this.plants,
      crates,
      decks,
      ramps: this.navRamps,
      blockers,
      spawnPoints: players,
      botSpawns: bots,
      chests: weaponSpots.chests,
      lootSpawns: weaponSpots.lootSpawns,
      landmarks: this.landmarks,
      lanes: this.lanes,
    };
  }

  /**
   * Waffen-Quellen auseinanderziehen.
   *
   * Zwei Regeln, beide deterministisch und pro Karte gerechnet:
   *
   * 1. Feste Waffen-Spawns halten `weaponSourceSpacing` zueinander ein
   *    (mindestens 12 % des Kartenradius, damit es auch auf der 120-m-
   *    Werkzeugkarte passt). Der zuerst eingetragene Platz gewinnt - die
   *    Reihenfolge im Generator ist fest, damit derselbe Seed dieselbe Karte
   *    ergibt.
   * 2. Truhen, die naeher als `weaponChestSpacing` an einer festen Waffe
   *    stehen, bekommen `weaponFree`: sie werfen dann keine Waffe mehr ab.
   *    So liegt nie eine Waffe neben einer Waffen-Truhe.
   */
  private resolveWeaponSpots(): {
    lootSpawns: ArenaLootAnchor[];
    chests: ArenaChestAnchor[];
  } {
    const spacing = Math.max(LOOT.weaponSourceSpacing, this.bounds.halfSize * 0.12);
    const kept: ArenaLootAnchor[] = [];

    for (const spot of this.lootSpawns) {
      const tooClose = kept.some(
        (other) => Math.hypot(other.x - spot.x, other.z - spot.z) < spacing
      );
      if (tooClose) continue;
      kept.push(spot);
    }

    const chests = this.chests.map((chest) => {
      const weaponNext = kept.some(
        (spot) => Math.hypot(spot.x - chest.x, spot.z - chest.z) < LOOT.weaponChestSpacing
      );
      return weaponNext ? { ...chest, weaponFree: true } : chest;
    });

    return { lootSpawns: kept, chests };
  }
}

// --- Laufwege -------------------------------------------------------------

/**
 * Das Laufwegnetz: ein Randring und vier Trennstreifen zwischen Kern und
 * Aussensektoren. Diese Streifen bleiben garantiert frei von Props.
 */
export function defaultLanes(): MapLane[] {
  const half = MAP.halfSize;
  const lane = MAP.laneWidth / 2;
  const rimInner = 55;
  const separator = 24;
  const lanes: MapLane[] = [];

  for (const x of [-separator, separator]) {
    lanes.push({ id: `lane-x-${x}`, minX: x - lane, maxX: x + lane, minZ: -half + 2, maxZ: half - 2 });
  }
  for (const z of [-separator, separator]) {
    lanes.push({ id: `lane-z-${z}`, minX: -half + 2, maxX: half - 2, minZ: z - lane, maxZ: z + lane });
  }

  // Randring (Startpunkte liegen darin)
  lanes.push({ id: 'ring-n', minX: -half + 2, maxX: half - 2, minZ: rimInner, maxZ: half - 2 });
  lanes.push({ id: 'ring-s', minX: -half + 2, maxX: half - 2, minZ: -half + 2, maxZ: -rimInner });
  lanes.push({ id: 'ring-e', minX: rimInner, maxX: half - 2, minZ: -half + 2, maxZ: half - 2 });
  lanes.push({ id: 'ring-w', minX: -half + 2, maxX: -rimInner, minZ: -half + 2, maxZ: half - 2 });

  return lanes;
}

// --- Kleinkram ------------------------------------------------------------

export function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function pickSpread(points: readonly SpawnPoint[], wanted: number, minDistance: number): SpawnPoint[] {
  const chosen: SpawnPoint[] = [];

  for (const point of points) {
    if (chosen.length >= wanted) break;
    const tooClose = chosen.some(
      (other) => Math.hypot(other.x - point.x, other.z - point.z) < minDistance
    );
    if (tooClose) continue;
    chosen.push(point);
  }

  // Notfall: lieber dichter als gar keine Startpunkte
  for (const point of points) {
    if (chosen.length >= wanted) break;
    if (chosen.includes(point)) continue;
    chosen.push(point);
  }

  return chosen;
}
