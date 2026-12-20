import {
  GRID_SIZE,
  WALL_THICKNESS,
  gridCenter,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { ARENA, PLAYER, type CrateDefinition } from '@arena/shared/config/GameConfig';
import type { ArenaRect } from '@arena/shared/map/ArenaLayout';

/**
 * Kantenlaenge einer Navigationszelle in Weltenheiten.
 *
 * Bewusst 1 m statt der im Plan angedachten 2 m: Waende sind nur 0,3 m dick, im
 * 2-m-Raster wird daraus eine 4 m breite Sperre (zwei Zellen). Mit 1 m bleibt die
 * Umleitung nah an der echten Wand. Die Arena hat dann 56 x 56 = 3136 Zellen -
 * fuer A* voellig unkritisch.
 */
export const NAV_CELL_SIZE = 1;

/** Was das Raster von einem Bauteil wissen muss. */
export interface NavPieceLike {
  type: BuildPieceType;
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY: number;
}

/**
 * NavGrid - begehbares Raster fuer die Bot-Navigation.
 *
 * Speichert nur "blockiert / frei" auf einer 2D-Ebene. Kisten und Waende
 * blockieren, Boeden und Rampen nicht (Rampen werden ueber die Physik erstiegen).
 * Bauteile werden ueber ihre ID eingetragen, damit sie beim Zerstoeren wieder
 * herausgenommen werden koennen.
 */
export class NavGrid {
  public readonly cellSize: number;
  public readonly cols: number;
  public readonly rows: number;

  private readonly halfSize: number;
  private readonly blocked: Uint8Array;
  private readonly pieceCells = new Map<string, number[]>();

  constructor(halfSize: number = ARENA.halfSize, cellSize: number = NAV_CELL_SIZE) {
    this.halfSize = halfSize;
    this.cellSize = cellSize;
    this.cols = Math.ceil((halfSize * 2) / cellSize);
    this.rows = this.cols;
    this.blocked = new Uint8Array(this.cols * this.rows);
  }

  /** Wie viele Zellen aktuell blockiert sind (Diagnose/Tests). */
  public get blockedCount(): number {
    let count = 0;
    for (let i = 0; i < this.blocked.length; i += 1) {
      if (this.blocked[i] === 1) count += 1;
    }
    return count;
  }

  public get pieceCount(): number {
    return this.pieceCells.size;
  }

  // --- Koordinaten -------------------------------------------------------
  public worldToCell(value: number): number {
    const raw = Math.floor((value + this.halfSize) / this.cellSize);
    return Math.max(0, Math.min(this.cols - 1, raw));
  }

  public cellCenter(index: number): number {
    return -this.halfSize + (index + 0.5) * this.cellSize;
  }

  public index(cx: number, cz: number): number {
    return cz * this.cols + cx;
  }

  public isInside(cx: number, cz: number): boolean {
    return cx >= 0 && cz >= 0 && cx < this.cols && cz < this.rows;
  }

  public isBlocked(cx: number, cz: number): boolean {
    if (!this.isInside(cx, cz)) return true;
    return this.blocked[this.index(cx, cz)] === 1;
  }

  /** Direkt setzen - fuer Tests und Sonderfaelle. */
  public setBlocked(cx: number, cz: number, value: boolean): void {
    if (!this.isInside(cx, cz)) return;
    this.blocked[this.index(cx, cz)] = value ? 1 : 0;
  }

  public clear(): void {
    this.blocked.fill(0);
    this.pieceCells.clear();
  }

  // --- Aufbau ------------------------------------------------------------
  /**
   * Raster aus Kisten und den festen Bauwerken neu aufbauen.
   *
   * `blockers` sind die Grundflaechen der Bauwerke, die eine laufende Figur
   * aufhalten (Pfeiler, Tunnelwaende, Container). Decken und Bruecken liegen
   * ueber Kopfhoehe und stehen deshalb nicht in der Liste - unter ihnen kann
   * ein Bot weiterlaufen.
   */
  public rebuild(
    crates: readonly CrateDefinition[],
    blockers: readonly ArenaRect[] = []
  ): void {
    this.clear();

    for (const crate of crates) {
      const halfW = crate.w / 2 + PLAYER.radius;
      const halfD = crate.d / 2 + PLAYER.radius;
      this.markBox(crate.x - halfW, crate.x + halfW, crate.z - halfD, crate.z + halfD, null);
    }

    for (const rect of blockers) {
      this.markBox(
        rect.minX - PLAYER.radius,
        rect.maxX + PLAYER.radius,
        rect.minZ - PLAYER.radius,
        rect.maxZ + PLAYER.radius,
        null
      );
    }
  }

  /**
   * Bauteil eintragen. Nur Waende blockieren - Boeden und Rampen bleiben
   * begehbar, weil die Physik sie als Laufflaeche behandelt.
   */
  public addPiece(id: string, piece: NavPieceLike): void {
    this.removePiece(id);
    if (piece.type !== 'wall') return;

    const rotation = normalizeRotation(piece.rotationY);
    const swapped = rotation === 90 || rotation === 270;
    const halfX = (swapped ? GRID_SIZE : WALL_THICKNESS) / 2 + PLAYER.radius;
    const halfZ = (swapped ? WALL_THICKNESS : GRID_SIZE) / 2 + PLAYER.radius;

    const cx = gridCenter(piece.gridX);
    const cz = gridCenter(piece.gridZ);

    const cells: number[] = [];
    this.markBox(cx - halfX, cx + halfX, cz - halfZ, cz + halfZ, cells);
    this.pieceCells.set(id, cells);
  }

  /** Bauteil wieder austragen (z. B. nach dem Zerstoeren). */
  public removePiece(id: string): boolean {
    const cells = this.pieceCells.get(id);
    if (!cells) return false;

    for (const cell of cells) {
      if (this.blocked[cell] === 1) this.blocked[cell] = 0;
    }
    this.pieceCells.delete(id);
    return true;
  }

  /** Zellen eines Rechtecks markieren; sammelt die Indizes optional ein. */
  private markBox(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    collector: number[] | null
  ): void {
    const x0 = this.worldToCell(minX);
    const x1 = this.worldToCell(maxX);
    const z0 = this.worldToCell(minZ);
    const z1 = this.worldToCell(maxZ);

    for (let cz = z0; cz <= z1; cz += 1) {
      for (let cx = x0; cx <= x1; cx += 1) {
        if (!this.isInside(cx, cz)) continue;
        const cell = this.index(cx, cz);
        this.blocked[cell] = 1;
        collector?.push(cell);
      }
    }
  }
}
