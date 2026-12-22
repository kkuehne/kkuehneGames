import {
  GRID_SIZE,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import {
  ARENA,
  PLAYER,
  type CrateDefinition,
} from '@arena/shared/config/GameConfig';
import type {
  ArenaNavDeck,
  ArenaNavRamp,
  ArenaRect,
} from '@arena/shared/map/ArenaLayout';
import {
  type TerrainGenerator,
} from '@arena/shared/terrain/TerrainGenerator';
import {
  type FoliageInstance,
} from '@arena/shared/terrain/FoliageGenerator';
import { NavGridPieces } from './NavGridPieces.ts';
import { NavGridTerrain } from './NavGridTerrain.ts';

/**
 * Kantenlaenge einer Navigationszelle in Weltenheiten.
 *
 * 2 m: die 120-m-Karte wird zu 60 x 60 Zellen je Ebene, die Alt-Arena (56 m)
 * zu 28 x 28. Duenne Waende (0,3 m) werden dabei bewusst konservativ ueberlappt
 * eingetragen - eine Wand darf nie "zwischen" zwei Zellmitten verschwinden.
 */
export const NAV_CELL_SIZE = 2;

/** Zusaetzlicher Sicherheitsabstand zur Spielerkapsel. */
export const NAV_MARGIN = 0.15;

/** Was das Raster von einem Bauteil wissen muss. */
export interface NavPieceLike {
  type: BuildPieceType;
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY: number;
}

export interface NavBuildOptions {
  /** Begehbare Decks (Turmdeck, Bruecken, Plattformen, Spitze) */
  decks?: readonly ArenaNavDeck[];
  /** Rampen als Verbindung zwischen zwei Ebenen */
  ramps?: readonly ArenaNavRamp[];
  /**
   * Landschaft der Runde. Ist sie gesetzt, gelten Zellen auf Fels- und
   * Gelaendekanten ueber 45 Grad als blockiert und die Pfadhoehen folgen dem
   * Boden statt der Null-Ebene.
   */
  terrain?: TerrainGenerator | null;
  /** Baeume und grosse Felsen - sperren ihre Zellen wie Pfeiler. */
  foliage?: readonly FoliageInstance[];
  /**
   * Garantierte Laufwege. Dort sperrt das Gelaende nie: die Pfade sind
   * eingeebnet und bleiben auch dann begehbar, wenn direkt daneben eine
   * Felskante liegt.
   */
  lanes?: readonly ArenaRect[];
}

/** Kante zu einer anderen Zelle (Rampe zwischen zwei Ebenen). */
export interface NavEdge {
  node: number;
  cost: number;
}

interface CellPos {
  cx: number;
  cz: number;
  layer: number;
}

/**
 * NavGrid - begehbares, mehrstufiges Raster fuer die Bot-Navigation.
 *
 * Ebenen: Boden (y = 0), Deck (y = 4,4) und Turmspitze (y = 7,4). Eine Zelle
 * ist nur dann begehbar, wenn es dort wirklich eine Flaeche gibt; Rampen
 * verbinden die Ebenen. Dadurch laeuft ein Bot nicht unter einer Bruecke
 * entlang, wenn er eigentlich auf die Plattform will.
 *
 * Blockiert wird zweistufig:
 * - `staticBlocked` fuer Kisten, Pfeiler, Container und Rampenkoerper
 * - `blockRefs` fuer gebaute Waende (Referenzzaehlung, damit das Zerstoeren
 *   einer Wand keine Zelle freigibt, die noch von einer anderen gehalten wird)
 */
export class NavGrid {
  public readonly cellSize: number;
  public readonly cols: number;
  public readonly rows: number;
  public readonly halfSize: number;
  public layerHeights: number[] = [0];
  public staticWalk!: Uint8Array;
  public walkRefs!: Uint16Array;
  public staticBlocked!: Uint8Array;
  public blockRefs!: Uint16Array;
  /** Gelaende der aktuellen Karte (null = flache Werkzeugkarte) */
  public terrain: TerrainGenerator | null = null;
  /** Garantierte Laufwege (dort blockiert das Gelaende nicht) */
  public lanes: readonly ArenaRect[] = [];
  public readonly pieceCells = new Map<string, number[]>();
  public readonly pieceWalk = new Map<string, number[]>();
  public readonly pieceEdges = new Map<string, [number, number][]>();
  public readonly edges = new Map<number, NavEdge[]>();

  public readonly navGridPieces = new NavGridPieces(this);
  public readonly navGridTerrain = new NavGridTerrain(this);

  // --- Oeffentliche Schnittstelle (delegiert an NavGridPieces) ------------

  /** Bauteil eintragen (Waende, Rampen, Decks) - Details in NavGridPieces. */
  public addPiece(id: string, piece: NavPieceLike): void {
    this.navGridPieces.addPiece(id, piece);
  }

  /** Bauteil entfernen; true, wenn es eingetragen war. */
  public removePiece(id: string): boolean {
    return this.navGridPieces.removePiece(id);
  }

  constructor(halfSize: number = ARENA.halfSize, cellSize: number = NAV_CELL_SIZE) {
    this.halfSize = halfSize;
    this.cellSize = cellSize;
    this.cols = Math.max(1, Math.ceil((halfSize * 2) / cellSize));
    this.rows = this.cols;
    this.allocate([0]);
  }

  // --- Diagnose ----------------------------------------------------------
  /** Wie viele Zellen (ueber alle Ebenen) aktuell blockiert sind. */
  public get blockedCount(): number {
    let count = 0;
    for (let node = 0; node < this.nodeTotal; node += 1) {
      if (this.isBlockedNode(node)) count += 1;
    }
    return count;
  }

  public get pieceCount(): number {
    return this.pieceCells.size + this.pieceWalk.size + this.pieceEdges.size;
  }

  public get layerCount(): number {
    return this.layerHeights.length;
  }

  public get nodeTotal(): number {
    return this.cellCount * this.layerHeights.length;
  }

  public get cellCount(): number {
    return this.cols * this.rows;
  }

  public layerHeight(layer: number): number {
    return this.layerHeights[layer] ?? 0;
  }

  /**
   * Standhoehe einer Zelle. Auf der Bodenebene folgt sie der Landschaft,
   * auf Decks bleibt es die Deckhoehe - der Pfad traegt damit die echte
   * Hoehe, an der ein Bot laeuft.
   */
  public heightAt(cx: number, cz: number, layer = 0): number {
    if (layer === 0 && this.terrain) {
      return this.terrain.getHeightAt(this.cellCenter(cx), this.cellCenter(cz));
    }
    return this.layerHeight(layer);
  }

  public get layers(): readonly number[] {
    return this.layerHeights;
  }

  // --- Koordinaten -------------------------------------------------------
  public worldToCell(value: number): number {
    const raw = Math.floor((value + this.halfSize) / this.cellSize);
    return Math.max(0, Math.min(this.cols - 1, raw));
  }

  public cellCenter(index: number): number {
    return -this.halfSize + (index + 0.5) * this.cellSize;
  }

  public isInside(cx: number, cz: number): boolean {
    return cx >= 0 && cz >= 0 && cx < this.cols && cz < this.rows;
  }

  /** Index einer Zelle auf einer Ebene. */
  public node(cx: number, cz: number, layer = 0): number {
    return layer * this.cellCount + cz * this.cols + cx;
  }

  public cellOfNode(node: number): CellPos {
    const layer = Math.floor(node / this.cellCount);
    const rest = node - layer * this.cellCount;
    return {
      cx: rest % this.cols,
      cz: Math.floor(rest / this.cols),
      layer: Math.max(0, Math.min(this.layerHeights.length - 1, layer)),
    };
  }

  /**
   * Ebene zu einer Standhoehe: die hoechste Flaeche, die nicht mehr als 0,6 m
   * ueber den Fuessen liegt. Ein Bot auf einer 2,4-m-Kiste bleibt damit auf
   * dem Boden statt auf dem 4,4-m-Deck zu landen.
   */
  public layerForY(y: number): number {
    let best = 0;

    for (let index = 0; index < this.layerHeights.length; index += 1) {
      if (this.layerHeights[index]! <= y + 0.6) best = index;
    }

    return best;
  }

  /** Ebene, auf der ein Bauteil steht (Grundflaeche der Rasterhoehe). */
  public layerForPiece(gridY: number): number {
    return this.layerForY(gridY * GRID_SIZE);
  }

  // --- Abfragen ----------------------------------------------------------
  public isWalkableNode(node: number): boolean {
    return this.staticWalk[node] === 1 || this.walkRefs[node]! > 0;
  }

  public isBlockedNode(node: number): boolean {
    return (
      !this.isWalkableNode(node) ||
      this.staticBlocked[node] === 1 ||
      this.blockRefs[node]! > 0
    );
  }

  public isBlockedAt(cx: number, cz: number, layer = 0): boolean {
    if (!this.isInside(cx, cz)) return true;
    if (layer < 0 || layer >= this.layerHeights.length) return true;
    return this.isBlockedNode(this.node(cx, cz, layer));
  }

  /** Ebene 0 - Kurzform fuer bestehende Aufrufer und Tests. */
  public isBlocked(cx: number, cz: number): boolean {
    return this.isBlockedAt(cx, cz, 0);
  }

  /** Direkt setzen - fuer Tests und Sonderfaelle (Ebene 0). */
  public setBlocked(cx: number, cz: number, value: boolean): void {
    this.setBlockedAt(cx, cz, 0, value);
  }

  public setBlockedAt(cx: number, cz: number, layer: number, value: boolean): void {
    if (!this.isInside(cx, cz)) return;
    if (layer < 0 || layer >= this.layerHeights.length) return;
    this.staticBlocked[this.node(cx, cz, layer)] = value ? 1 : 0;
  }

  public neighbours(node: number): readonly NavEdge[] {
    return this.edges.get(node) ?? EMPTY_EDGES;
  }

  public clear(): void {
    this.staticWalk.fill(0);
    this.walkRefs.fill(0);
    this.staticBlocked.fill(0);
    this.blockRefs.fill(0);
    this.pieceCells.clear();
    this.pieceWalk.clear();
    this.pieceEdges.clear();
    this.edges.clear();
    this.terrain = null;
    this.lanes = [];
  }

  // --- Aufbau ------------------------------------------------------------
  /**
   * Raster aus Kisten, festen Bauwerken, Decks und Rampen neu aufbauen.
   *
   * `blockers` sind die Grundflaechen der Bauwerke, die eine laufende Figur
   * aufhalten (Pfeiler, Tunnelwaende, Container). Decken und Bruecken liegen
   * ueber Kopfhoehe und stehen deshalb nicht in der Liste - unter ihnen kann
   * ein Bot weiterlaufen. Begehbare Decks kommen ueber `options.decks`.
   */
  public rebuild(
    crates: readonly CrateDefinition[],
    blockers: readonly ArenaRect[] = [],
    options: NavBuildOptions = {}
  ): void {
    const heights = new Set<number>([0]);
    for (const deck of options.decks ?? []) heights.add(deck.height);

    this.allocate([...heights].sort((a, b) => a - b));
    this.terrain = options.terrain ?? null;
    this.lanes = options.lanes ?? [];

    // Boden: ueberall begehbar, wo ihn kein Hindernis versperrt
    for (let cz = 0; cz < this.rows; cz += 1) {
      for (let cx = 0; cx < this.cols; cx += 1) {
        this.staticWalk[this.node(cx, cz, 0)] = 1;
      }
    }

    // Decks (Turm, Bruecken, Plattformen, Spitze)
    for (const deck of options.decks ?? []) {
      const layer = this.layerHeights.indexOf(deck.height);
      if (layer < 0) continue;
      for (const rect of deck.rects) {
        this.navGridPieces.markWalkableCenters(rect.minX, rect.maxX, rect.minZ, rect.maxZ, layer);
      }
    }

    const reach = PLAYER.radius + NAV_MARGIN;

    for (const crate of crates) {
      const halfW = crate.w / 2 + reach;
      const halfD = crate.d / 2 + reach;
      this.navGridPieces.markBlockedCenters(crate.x - halfW, crate.x + halfW, crate.z - halfD, crate.z + halfD, 0);
    }

    for (const rect of blockers) {
      this.navGridPieces.markBlockedCenters(
        rect.minX - reach,
        rect.maxX + reach,
        rect.minZ - reach,
        rect.maxZ + reach,
        0
      );
    }

    for (const ramp of options.ramps ?? []) {
      this.navGridPieces.applyRamp(ramp);
    }

    this.navGridTerrain.applyTerrain();
    this.navGridTerrain.applyFoliage(options.foliage ?? []);
  }

  // --- Intern ------------------------------------------------------------
  public allocate(layerHeights: number[]): void {
    this.layerHeights = layerHeights;
    const total = this.cellCount * layerHeights.length;
    this.staticWalk = new Uint8Array(total);
    this.walkRefs = new Uint16Array(total);
    this.staticBlocked = new Uint8Array(total);
    this.blockRefs = new Uint16Array(total);
    this.pieceCells.clear();
    this.pieceWalk.clear();
    this.pieceEdges.clear();
    this.edges.clear();

    // Der Arena-Boden ist ueberall begehbar - Hindernisse kommen danach.
    for (let cz = 0; cz < this.rows; cz += 1) {
      for (let cx = 0; cx < this.cols; cx += 1) {
        this.staticWalk[this.node(cx, cz, 0)] = 1;
      }
    }
  }

  public addEdge(a: number, b: number, cost: number): void {
    pushEdge(this.edges, a, { node: b, cost });
    pushEdge(this.edges, b, { node: a, cost });
  }

  public removeEdge(a: number, b: number): void {
    this.edges.set(
      a,
      (this.edges.get(a) ?? []).filter((edge) => edge.node !== b)
    );
    this.edges.set(
      b,
      (this.edges.get(b) ?? []).filter((edge) => edge.node !== a)
    );
  }
}

export const EMPTY_EDGES: readonly NavEdge[] = [];

export function pushEdge(map: Map<number, NavEdge[]>, node: number, edge: NavEdge): void {
  const list = map.get(node);
  if (list) {
    if (!list.some((existing) => existing.node === edge.node)) list.push(edge);
    return;
  }
  map.set(node, [edge]);
}

/**
 * Richtung der hohen Rampenkante als Zellschritt.
 * 0 = hoch nach -Z, 90 = -X, 180 = +Z, 270 = +X (wie im Bau-System).
 */
export function rampDirection(rotationY: number): { x: number; z: number } {
  switch (normalizeRotation(rotationY)) {
    case 90:
      return { x: -1, z: 0 };
    case 180:
      return { x: 0, z: 1 };
    case 270:
      return { x: 1, z: 0 };
    default:
      return { x: 0, z: -1 };
  }
}
