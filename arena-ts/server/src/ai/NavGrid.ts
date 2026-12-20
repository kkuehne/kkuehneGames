import {
  GRID_SIZE,
  WALL_THICKNESS,
  gridCenter,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { ARENA, PLAYER, type CrateDefinition } from '@arena/shared/config/GameConfig';
import type { ArenaNavDeck, ArenaNavRamp, ArenaRect } from '@arena/shared/map/ArenaLayout';
import { TERRAIN, type TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import { foliageBlockRadius, type FoliageInstance } from '@arena/shared/terrain/FoliageGenerator';

/**
 * Kantenlaenge einer Navigationszelle in Weltenheiten.
 *
 * 2 m: die 120-m-Karte wird zu 60 x 60 Zellen je Ebene, die Alt-Arena (56 m)
 * zu 28 x 28. Duenne Waende (0,3 m) werden dabei bewusst konservativ ueberlappt
 * eingetragen - eine Wand darf nie "zwischen" zwei Zellmitten verschwinden.
 */
export const NAV_CELL_SIZE = 2;

/** Zusaetzlicher Sicherheitsabstand zur Spielerkapsel. */
const NAV_MARGIN = 0.15;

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

  private readonly halfSize: number;
  private layerHeights: number[] = [0];

  private staticWalk!: Uint8Array;
  private walkRefs!: Uint16Array;
  private staticBlocked!: Uint8Array;
  private blockRefs!: Uint16Array;

  /** Gelaende der aktuellen Karte (null = flache Werkzeugkarte) */
  private terrain: TerrainGenerator | null = null;
  /** Garantierte Laufwege (dort blockiert das Gelaende nicht) */
  private lanes: readonly ArenaRect[] = [];

  private readonly pieceCells = new Map<string, number[]>();
  private readonly pieceWalk = new Map<string, number[]>();
  private readonly pieceEdges = new Map<string, [number, number][]>();
  private readonly edges = new Map<number, NavEdge[]>();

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
        this.markWalkableCenters(rect.minX, rect.maxX, rect.minZ, rect.maxZ, layer);
      }
    }

    const reach = PLAYER.radius + NAV_MARGIN;

    for (const crate of crates) {
      const halfW = crate.w / 2 + reach;
      const halfD = crate.d / 2 + reach;
      this.markBlockedCenters(crate.x - halfW, crate.x + halfW, crate.z - halfD, crate.z + halfD, 0);
    }

    for (const rect of blockers) {
      this.markBlockedCenters(
        rect.minX - reach,
        rect.maxX + reach,
        rect.minZ - reach,
        rect.maxZ + reach,
        0
      );
    }

    for (const ramp of options.ramps ?? []) {
      this.applyRamp(ramp);
    }

    this.applyTerrain();
    this.applyFoliage(options.foliage ?? []);
  }

  /**
   * Bauteil eintragen.
   *
   * Waende blockieren ihre Ebene (eine Wand auf dem Deck sperrt nicht den
   * Boden darunter). Boeden machen ihre Zelle begehbar, Rampen verbinden die
   * Ebene darunter mit der darueber.
   */
  public addPiece(id: string, piece: NavPieceLike): void {
    this.removePiece(id);

    const layer = this.layerForPiece(piece.gridY);

    if (piece.type === 'wall') {
      const cells = this.wallCells(piece, layer);
      for (const cell of cells) this.blockRefs[cell] = this.blockRefs[cell]! + 1;
      this.pieceCells.set(id, cells);
      return;
    }

    if (piece.type === 'floor') {
      // Eine 4-m-Platte deckt bis zu vier 2-m-Zellen ab - alle werden begehbar.
      const nodes: number[] = [];
      const cx = gridCenter(piece.gridX);
      const cz = gridCenter(piece.gridZ);
      const half = GRID_SIZE / 2;

      for (let iz = this.worldToCell(cz - half); iz <= this.worldToCell(cz + half); iz += 1) {
        for (let ix = this.worldToCell(cx - half); ix <= this.worldToCell(cx + half); ix += 1) {
          if (!this.isInside(ix, iz)) continue;
          const centerX = this.cellCenter(ix);
          const centerZ = this.cellCenter(iz);
          if (centerX < cx - half || centerX > cx + half) continue;
          if (centerZ < cz - half || centerZ > cz + half) continue;

          const node = this.node(ix, iz, layer);
          if (nodes.includes(node)) continue;
          this.walkRefs[node] = this.walkRefs[node]! + 1;
          nodes.push(node);
        }
      }

      this.pieceWalk.set(id, nodes);
      return;
    }

    // Rampe: Fuss- und Hochzelle verbinden, Rampenkoerper am Boden sperren.
    // Die Zellen liegen knapp AUSSERHALB der Rampenkanten - die Rampenflaeche
    // selbst ist am Boden kein Standplatz.
    const direction = rampDirection(piece.rotationY);
    if (direction.x === 0 && direction.z === 0) return;

    const upLayer = this.layerForPiece(piece.gridY + 1);
    if (upLayer === layer) return;

    const centerX = gridCenter(piece.gridX);
    const centerZ = gridCenter(piece.gridZ);
    const edge = GRID_SIZE / 2 + 0.01;
    const footX = centerX - direction.x * edge;
    const footZ = centerZ - direction.z * edge;
    const topX = centerX + direction.x * edge;
    const topZ = centerZ + direction.z * edge;

    const baseCx = this.worldToCell(footX);
    const baseCz = this.worldToCell(footZ);
    const highCx = this.worldToCell(topX);
    const highCz = this.worldToCell(topZ);
    if (!this.isInside(baseCx, baseCz) || !this.isInside(highCx, highCz)) return;

    const lowNode = this.node(baseCx, baseCz, layer);
    const highNode = this.node(highCx, highCz, upLayer);
    this.addEdge(lowNode, highNode, GRID_SIZE / this.cellSize + 1);
    this.pieceEdges.set(id, [[lowNode, highNode]]);

    // Der Rampenkoerper ist am Boden kein Durchgang (nur die Basis bleibt frei).
    const body: number[] = [];
    const samples = Math.max(2, Math.ceil(GRID_SIZE / (this.cellSize / 2)));
    for (let index = 0; index <= samples; index += 1) {
      const t = index / samples;
      const x = centerX - direction.x * GRID_SIZE / 2 + direction.x * GRID_SIZE * t;
      const z = centerZ - direction.z * GRID_SIZE / 2 + direction.z * GRID_SIZE * t;
      const cx = this.worldToCell(x);
      const cz = this.worldToCell(z);
      if (!this.isInside(cx, cz)) continue;
      const node = this.node(cx, cz, layer);
      if (node === lowNode) continue;
      if (body.includes(node)) continue;
      body.push(node);
      this.blockRefs[node] = this.blockRefs[node]! + 1;
    }
    if (body.length > 0) this.pieceCells.set(id, body);
  }

  /** Bauteil wieder austragen (z. B. nach dem Zerstoeren). */
  public removePiece(id: string): boolean {
    let removed = false;

    const cells = this.pieceCells.get(id);
    if (cells) {
      for (const cell of cells) {
        const next = this.blockRefs[cell]! - 1;
        this.blockRefs[cell] = next > 0 ? next : 0;
      }
      this.pieceCells.delete(id);
      removed = true;
    }

    const walk = this.pieceWalk.get(id);
    if (walk) {
      for (const node of walk) {
        const next = this.walkRefs[node]! - 1;
        this.walkRefs[node] = next > 0 ? next : 0;
      }
      this.pieceWalk.delete(id);
      removed = true;
    }

    const links = this.pieceEdges.get(id);
    if (links) {
      for (const [a, b] of links) this.removeEdge(a, b);
      this.pieceEdges.delete(id);
      removed = true;
    }

    return removed;
  }

  // --- Intern ------------------------------------------------------------
  private allocate(layerHeights: number[]): void {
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

  private addEdge(a: number, b: number, cost: number): void {
    pushEdge(this.edges, a, { node: b, cost });
    pushEdge(this.edges, b, { node: a, cost });
  }

  /**
   * Steile Gelaendekanten sperren.
   *
   * Alles ueber 45 Grad ist fuer Bots eine Wand - sie laufen aussen herum,
   * statt am Hang zu kleben. Der Spieler kommt mit 50 Grad Kletterwinkel
   * weiterhin hoch; das Raster ist bewusst etwas vorsichtiger.
   */
  private applyTerrain(): void {
    const terrain = this.terrain;
    if (!terrain) return;

    for (let cz = 0; cz < this.rows; cz += 1) {
      for (let cx = 0; cx < this.cols; cx += 1) {
        const node = this.node(cx, cz, 0);
        if (this.staticBlocked[node] === 1) continue;
        if (this.staticWalk[node] !== 1 && this.walkRefs[node] === 0) continue;
        if (this.isOnLane(this.cellCenter(cx), this.cellCenter(cz))) continue;

        const slope = terrain.getSlopeAt(this.cellCenter(cx), this.cellCenter(cz));
        if (slope > TERRAIN.cliffSlope) this.staticBlocked[node] = 1;
      }
    }
  }

  /** Liegt die Zelle in einem garantierten Laufweg? */
  private isOnLane(x: number, z: number): boolean {
    for (const lane of this.lanes) {
      if (x >= lane.minX && x <= lane.maxX && z >= lane.minZ && z <= lane.maxZ) return true;
    }
    return false;
  }

  /** Baumstaemme und grosse Felsen blockieren ihre Zellen am Boden. */
  private applyFoliage(foliage: readonly FoliageInstance[]): void {
    for (const item of foliage) {
      const radius = foliageBlockRadius(item);
      if (radius <= 0) continue;

      // Pflanzen auf einer Plateau-Ebene sperren ihre Etage, nicht den Boden
      // darunter. Sonst wuerde eine Palme auf 6 m die Wiese unter der Klippe
      // blockieren. Liegt an der Stelle keine Deck-Flaeche, bleibt es beim
      // Boden - ein Baum im Tal darf keine Terrasse in der Naehe sperren.
      const cx = this.worldToCell(item.x);
      const cz = this.worldToCell(item.z);
      let layer = this.layerForY(item.y + 0.2);
      if (!this.isWalkableNode(this.node(cx, cz, layer))) layer = 0;
      this.markBlockedCenters(
        item.x - radius,
        item.x + radius,
        item.z - radius,
        item.z + radius,
        layer
      );
    }
  }

  private removeEdge(a: number, b: number): void {
    this.edges.set(
      a,
      (this.edges.get(a) ?? []).filter((edge) => edge.node !== b)
    );
    this.edges.set(
      b,
      (this.edges.get(b) ?? []).filter((edge) => edge.node !== a)
    );
  }

  /** Rampe aus dem Arena-Layout: Ebene verbinden und Koerper sperren. */
  private applyRamp(ramp: ArenaNavRamp): void {
    const lowLayer = this.layerForY(ramp.low.y);
    const highLayer = this.layerForY(ramp.high.y);
    if (lowLayer === highLayer) return;

    const lowCx = this.worldToCell(ramp.low.x);
    const lowCz = this.worldToCell(ramp.low.z);
    const highCx = this.worldToCell(ramp.high.x);
    const highCz = this.worldToCell(ramp.high.z);

    const dx = ramp.high.x - ramp.low.x;
    const dz = ramp.high.z - ramp.low.z;
    const span = Math.hypot(dx, dz);
    const lowNode = this.node(lowCx, lowCz, lowLayer);
    const highNode = this.node(highCx, highCz, highLayer);

    this.addEdge(lowNode, highNode, span / this.cellSize + 1);

    // Unter dem Rampenkoerper ist kein Durchgang. Die Basiszelle bleibt frei,
    // damit der Pfad dort auf die Rampe treten kann.
    const steps = Math.max(2, Math.ceil(span / (this.cellSize / 2)));
    for (let index = 0; index <= steps; index += 1) {
      const t = index / steps;
      const cx = this.worldToCell(ramp.low.x + dx * t);
      const cz = this.worldToCell(ramp.low.z + dz * t);
      if (!this.isInside(cx, cz)) continue;
      const node = this.node(cx, cz, lowLayer);
      if (node === lowNode || node === highNode) continue;
      this.staticBlocked[node] = 1;
    }
  }

  /** Zellen einer Wand: lange Achse nach Zellmitten, duenne Achse ueberlappend. */
  private wallCells(piece: NavPieceLike, layer: number): number[] {
    const rotation = normalizeRotation(piece.rotationY);
    const runsAlongX = rotation === 90 || rotation === 270;
    const cx = gridCenter(piece.gridX);
    const cz = gridCenter(piece.gridZ);
    const reach = PLAYER.radius + NAV_MARGIN;
    const halfLength = GRID_SIZE / 2;

    const cells: number[] = [];
    const minX = runsAlongX ? cx - halfLength : cx - WALL_THICKNESS / 2 - reach;
    const maxX = runsAlongX ? cx + halfLength : cx + WALL_THICKNESS / 2 + reach;
    const minZ = runsAlongX ? cz - WALL_THICKNESS / 2 - reach : cz - halfLength;
    const maxZ = runsAlongX ? cz + WALL_THICKNESS / 2 + reach : cz + halfLength;

    for (let iz = this.worldToCell(minZ); iz <= this.worldToCell(maxZ); iz += 1) {
      for (let ix = this.worldToCell(minX); ix <= this.worldToCell(maxX); ix += 1) {
        if (!this.isInside(ix, iz)) continue;

        const centerX = this.cellCenter(ix);
        const centerZ = this.cellCenter(iz);

        // Lange Achse: nur Zellen, deren Mitte wirklich an der Wand liegt.
        // Dunne Achse: jede beruehrte Zelle sperren - eine 0,3-m-Wand darf
        // nicht zwischen zwei Zellmitten verschwinden.
        if (runsAlongX) {
          if (centerX < minX || centerX > maxX) continue;
        } else if (centerZ < minZ || centerZ > maxZ) {
          continue;
        }

        cells.push(this.node(ix, iz, layer));
      }
    }

    return cells;
  }

  /** Zellen markieren, deren Mittelpunkt im Rechteck liegt. */
  private markBlockedCenters(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    layer: number
  ): void {
    for (let cz = this.worldToCell(minZ); cz <= this.worldToCell(maxZ); cz += 1) {
      for (let cx = this.worldToCell(minX); cx <= this.worldToCell(maxX); cx += 1) {
        if (!this.isInside(cx, cz)) continue;
        const centerX = this.cellCenter(cx);
        const centerZ = this.cellCenter(cz);
        if (centerX < minX || centerX > maxX) continue;
        if (centerZ < minZ || centerZ > maxZ) continue;
        this.staticBlocked[this.node(cx, cz, layer)] = 1;
      }
    }
  }

  /** Begehbare Zellen, deren Mittelpunkt im Rechteck liegt. */
  private markWalkableCenters(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    layer: number
  ): void {
    for (let cz = this.worldToCell(minZ); cz <= this.worldToCell(maxZ); cz += 1) {
      for (let cx = this.worldToCell(minX); cx <= this.worldToCell(maxX); cx += 1) {
        if (!this.isInside(cx, cz)) continue;
        const centerX = this.cellCenter(cx);
        const centerZ = this.cellCenter(cz);
        if (centerX < minX || centerX > maxX) continue;
        if (centerZ < minZ || centerZ > maxZ) continue;
        this.staticWalk[this.node(cx, cz, layer)] = 1;
      }
    }
  }
}

const EMPTY_EDGES: readonly NavEdge[] = [];

function pushEdge(map: Map<number, NavEdge[]>, node: number, edge: NavEdge): void {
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
function rampDirection(rotationY: number): { x: number; z: number } {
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
