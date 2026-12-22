import {
  GRID_SIZE,
  gridCenter,
} from '@arena/shared/building/BuildingConfig';
import {
  wallEdgeOffset,
  wallHalfExtents,
} from '@arena/shared/building/BuildingMath';
import {
  PLAYER,
} from '@arena/shared/config/GameConfig';
import type {
  ArenaNavRamp,
} from '@arena/shared/map/ArenaLayout';
import { NAV_MARGIN, rampDirection, NavGrid } from './NavGrid.ts';
import type { NavPieceLike } from './NavGrid.ts';

/**
 * NavGridPieces - Teil von NavGrid (ausgelagert, gleiche Logik).
 */
export class NavGridPieces {
  constructor(private readonly grid: NavGrid) {}

  /**
   * Bauteil eintragen.
   *
   * Waende blockieren ihre Ebene (eine Wand auf dem Deck sperrt nicht den
   * Boden darunter). Boeden machen ihre Zelle begehbar, Rampen verbinden die
   * Ebene darunter mit der darueber.
   */
  public addPiece(id: string, piece: NavPieceLike): void {
    this.removePiece(id);

    const layer = this.grid.layerForPiece(piece.gridY);

    if (piece.type === 'wall') {
      const cells = this.wallCells(piece, layer);
      for (const cell of cells) this.grid.blockRefs[cell] = this.grid.blockRefs[cell]! + 1;
      this.grid.pieceCells.set(id, cells);
      return;
    }

    if (piece.type === 'floor') {
      // Eine 4-m-Platte deckt bis zu vier 2-m-Zellen ab - alle werden begehbar.
      const nodes: number[] = [];
      const cx = gridCenter(piece.gridX);
      const cz = gridCenter(piece.gridZ);
      const half = GRID_SIZE / 2;

      for (let iz = this.grid.worldToCell(cz - half); iz <= this.grid.worldToCell(cz + half); iz += 1) {
        for (let ix = this.grid.worldToCell(cx - half); ix <= this.grid.worldToCell(cx + half); ix += 1) {
          if (!this.grid.isInside(ix, iz)) continue;
          const centerX = this.grid.cellCenter(ix);
          const centerZ = this.grid.cellCenter(iz);
          if (centerX < cx - half || centerX > cx + half) continue;
          if (centerZ < cz - half || centerZ > cz + half) continue;

          const node = this.grid.node(ix, iz, layer);
          if (nodes.includes(node)) continue;
          this.grid.walkRefs[node] = this.grid.walkRefs[node]! + 1;
          nodes.push(node);
        }
      }

      this.grid.pieceWalk.set(id, nodes);
      return;
    }

    // Rampe: Fuss- und Hochzelle verbinden, Rampenkoerper am Boden sperren.
    // Die Zellen liegen knapp AUSSERHALB der Rampenkanten - die Rampenflaeche
    // selbst ist am Boden kein Standplatz.
    const direction = rampDirection(piece.rotationY);
    if (direction.x === 0 && direction.z === 0) return;

    const upLayer = this.grid.layerForPiece(piece.gridY + 1);
    if (upLayer === layer) return;

    const centerX = gridCenter(piece.gridX);
    const centerZ = gridCenter(piece.gridZ);
    const edge = GRID_SIZE / 2 + 0.01;
    const footX = centerX - direction.x * edge;
    const footZ = centerZ - direction.z * edge;
    const topX = centerX + direction.x * edge;
    const topZ = centerZ + direction.z * edge;

    const baseCx = this.grid.worldToCell(footX);
    const baseCz = this.grid.worldToCell(footZ);
    const highCx = this.grid.worldToCell(topX);
    const highCz = this.grid.worldToCell(topZ);
    if (!this.grid.isInside(baseCx, baseCz) || !this.grid.isInside(highCx, highCz)) return;

    const lowNode = this.grid.node(baseCx, baseCz, layer);
    const highNode = this.grid.node(highCx, highCz, upLayer);
    this.grid.addEdge(lowNode, highNode, GRID_SIZE / this.grid.cellSize + 1);
    this.grid.pieceEdges.set(id, [[lowNode, highNode]]);

    // Der Rampenkoerper ist am Boden kein Durchgang (nur die Basis bleibt frei).
    const body: number[] = [];
    const samples = Math.max(2, Math.ceil(GRID_SIZE / (this.grid.cellSize / 2)));
    for (let index = 0; index <= samples; index += 1) {
      const t = index / samples;
      const x = centerX - direction.x * GRID_SIZE / 2 + direction.x * GRID_SIZE * t;
      const z = centerZ - direction.z * GRID_SIZE / 2 + direction.z * GRID_SIZE * t;
      const cx = this.grid.worldToCell(x);
      const cz = this.grid.worldToCell(z);
      if (!this.grid.isInside(cx, cz)) continue;
      const node = this.grid.node(cx, cz, layer);
      if (node === lowNode) continue;
      if (body.includes(node)) continue;
      body.push(node);
      this.grid.blockRefs[node] = this.grid.blockRefs[node]! + 1;
    }
    if (body.length > 0) this.grid.pieceCells.set(id, body);
  }

  /** Bauteil wieder austragen (z. B. nach dem Zerstoeren). */
  public removePiece(id: string): boolean {
    let removed = false;

    const cells = this.grid.pieceCells.get(id);
    if (cells) {
      for (const cell of cells) {
        const next = this.grid.blockRefs[cell]! - 1;
        this.grid.blockRefs[cell] = next > 0 ? next : 0;
      }
      this.grid.pieceCells.delete(id);
      removed = true;
    }

    const walk = this.grid.pieceWalk.get(id);
    if (walk) {
      for (const node of walk) {
        const next = this.grid.walkRefs[node]! - 1;
        this.grid.walkRefs[node] = next > 0 ? next : 0;
      }
      this.grid.pieceWalk.delete(id);
      removed = true;
    }

    const links = this.grid.pieceEdges.get(id);
    if (links) {
      for (const [a, b] of links) this.grid.removeEdge(a, b);
      this.grid.pieceEdges.delete(id);
      removed = true;
    }

    return removed;
  }

  /** Rampe aus dem Arena-Layout: Ebene verbinden und Koerper sperren. */
  public applyRamp(ramp: ArenaNavRamp): void {
    const lowLayer = this.grid.layerForY(ramp.low.y);
    const highLayer = this.grid.layerForY(ramp.high.y);
    if (lowLayer === highLayer) return;

    const lowCx = this.grid.worldToCell(ramp.low.x);
    const lowCz = this.grid.worldToCell(ramp.low.z);
    const highCx = this.grid.worldToCell(ramp.high.x);
    const highCz = this.grid.worldToCell(ramp.high.z);

    const dx = ramp.high.x - ramp.low.x;
    const dz = ramp.high.z - ramp.low.z;
    const span = Math.hypot(dx, dz);
    const lowNode = this.grid.node(lowCx, lowCz, lowLayer);
    const highNode = this.grid.node(highCx, highCz, highLayer);

    this.grid.addEdge(lowNode, highNode, span / this.grid.cellSize + 1);

    // Unter dem Rampenkoerper ist kein Durchgang. Die Basiszelle bleibt frei,
    // damit der Pfad dort auf die Rampe treten kann.
    const steps = Math.max(2, Math.ceil(span / (this.grid.cellSize / 2)));
    for (let index = 0; index <= steps; index += 1) {
      const t = index / steps;
      const cx = this.grid.worldToCell(ramp.low.x + dx * t);
      const cz = this.grid.worldToCell(ramp.low.z + dz * t);
      if (!this.grid.isInside(cx, cz)) continue;
      const node = this.grid.node(cx, cz, lowLayer);
      if (node === lowNode || node === highNode) continue;
      this.grid.staticBlocked[node] = 1;
    }
  }

  /** Zellen einer Wand: lange Achse nach Zellmitten, duenne Achse beidseits der Kante. */
  public wallCells(piece: NavPieceLike, layer: number): number[] {
    // Eine Wand steht auf einer Zellkante (2,00 m von der Zellmitte) - fuer die
    // Sperrung zaehlen die Zellen **links und rechts** dieser Kante.
    const offset = wallEdgeOffset(piece.rotationY);
    const half = wallHalfExtents(piece.rotationY);
    const cx = gridCenter(piece.gridX) + offset.x;
    const cz = gridCenter(piece.gridZ) + offset.z;
    const reach = PLAYER.radius + NAV_MARGIN + this.grid.cellSize / 2;
    const runsAlongX = half.halfX > half.halfZ;

    const cells: number[] = [];
    const minX = runsAlongX ? cx - half.halfX : cx - half.halfX - reach;
    const maxX = runsAlongX ? cx + half.halfX : cx + half.halfX + reach;
    const minZ = runsAlongX ? cz - half.halfZ - reach : cz - half.halfZ;
    const maxZ = runsAlongX ? cz + half.halfZ + reach : cz + half.halfZ;

    for (let iz = this.grid.worldToCell(minZ); iz <= this.grid.worldToCell(maxZ); iz += 1) {
      for (let ix = this.grid.worldToCell(minX); ix <= this.grid.worldToCell(maxX); ix += 1) {
        if (!this.grid.isInside(ix, iz)) continue;

        const centerX = this.grid.cellCenter(ix);
        const centerZ = this.grid.cellCenter(iz);

        // Lange Achse: nur Zellen, deren Mitte wirklich an der Wand liegt.
        // Dunne Achse: jede beruehrte Zelle sperren - eine 0,3-m-Wand darf
        // nicht zwischen zwei Zellmitten verschwinden.
        if (runsAlongX) {
          if (centerX < minX || centerX > maxX) continue;
        } else if (centerZ < minZ || centerZ > maxZ) {
          continue;
        }

        cells.push(this.grid.node(ix, iz, layer));
      }
    }

    return cells;
  }

  /** Zellen markieren, deren Mittelpunkt im Rechteck liegt. */
  public markBlockedCenters(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    layer: number
  ): void {
    for (let cz = this.grid.worldToCell(minZ); cz <= this.grid.worldToCell(maxZ); cz += 1) {
      for (let cx = this.grid.worldToCell(minX); cx <= this.grid.worldToCell(maxX); cx += 1) {
        if (!this.grid.isInside(cx, cz)) continue;
        const centerX = this.grid.cellCenter(cx);
        const centerZ = this.grid.cellCenter(cz);
        if (centerX < minX || centerX > maxX) continue;
        if (centerZ < minZ || centerZ > maxZ) continue;
        this.grid.staticBlocked[this.grid.node(cx, cz, layer)] = 1;
      }
    }
  }

  /** Begehbare Zellen, deren Mittelpunkt im Rechteck liegt. */
  public markWalkableCenters(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    layer: number
  ): void {
    for (let cz = this.grid.worldToCell(minZ); cz <= this.grid.worldToCell(maxZ); cz += 1) {
      for (let cx = this.grid.worldToCell(minX); cx <= this.grid.worldToCell(maxX); cx += 1) {
        if (!this.grid.isInside(cx, cz)) continue;
        const centerX = this.grid.cellCenter(cx);
        const centerZ = this.grid.cellCenter(cz);
        if (centerX < minX || centerX > maxX) continue;
        if (centerZ < minZ || centerZ > maxZ) continue;
        this.grid.staticWalk[this.grid.node(cx, cz, layer)] = 1;
      }
    }
  }
}
