import {
  MAX_PIECES,
  cellKey,
  getPieceConfig,
  isBuildPieceType,
  isGridInsideArena,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { snapBuildTarget, normalizeBuildAim, type BuildAim } from '@arena/shared/building/BuildSnapping';
import { pointInsidePiece } from '@arena/shared/building/BuildingMath';
import { pieceGroundHeight, type TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import { BuildingPiece } from './BuildingPiece.ts';

export interface BuildRequest {
  type: BuildPieceType;
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY?: number;
  /**
   * Blickdaten des Spielers. Sind sie da, rechnet der Server das Feld mit
   * derselben Funktion wie der Client (shared/building/BuildSnapping) neu und
   * ignoriert die mitgeschickten Rasterkoordinaten.
   */
  aim?: BuildAim;
}

export type BuildRejection =
  | 'unbekannter-typ'
  | 'ausserhalb'
  | 'belegt'
  | 'limit'
  | 'ungueltig';

export interface BuildResult {
  ok: boolean;
  piece?: BuildingPiece;
  reason?: BuildRejection;
}

export interface BuildOptions {
  /**
   * Haltbarkeit aus dem Rucksack des Besitzers (Bau-Rucksack/Baupaket).
   * Ohne Angabe gilt die normale Wand.
   */
  maxHpMultiplier?: number;
  /**
   * Reichweite des Zielpunkts (Bau-Rucksack: 3.8 + 2 m). Server und Vorschau
   * muessen dieselbe Zahl benutzen, sonst baut man neben die Vorschau.
   */
  aimDistance?: number;
}

export interface DamageResult {
  damaged: boolean;
  destroyed: boolean;
  piece?: BuildingPiece;
}

/**
 * BuildingSystem - verwaltet alle Bauteile eines Raums.
 *
 * Ein Feld darf genau ein Bauteil tragen. Der Schluessel dafuer ist die
 * Rasterzelle; damit ist die Pruefung "ist frei?" ein Map-Lookup.
 */
export class BuildingSystem {
  private readonly pieces = new Map<string, BuildingPiece>();
  private readonly occupancy = new Map<string, string>();
  private nextId = 1;
  /**
   * Gelaende der aktuellen Runde. Ist es gesetzt, setzt jedes neue Bauteil auf
   * der Hoehe seines Rasterfeldes auf (`getHeightAt`) statt auf y = 0.
   */
  private terrain: TerrainGenerator | null = null;

  /** Neue Landschaft (Rundenwechsel) bekannt machen. */
  public setTerrain(terrain: TerrainGenerator | null): void {
    this.terrain = terrain;
  }

  /** Standhoehe des Gelaendes unter einem Rasterfeld (Rampen an der Fusskante). */
  public groundYAt(gridX: number, gridZ: number, type: BuildPieceType = 'wall', rotationY = 0): number {
    return this.terrain ? pieceGroundHeight(this.terrain, type, gridX, gridZ, rotationY) : 0;
  }

  public get count(): number {
    return this.pieces.size;
  }

  public get all(): BuildingPiece[] {
    return [...this.pieces.values()];
  }

  public getById(id: string): BuildingPiece | undefined {
    return this.pieces.get(id);
  }

  public isFree(gridX: number, gridY: number, gridZ: number): boolean {
    return !this.occupancy.has(cellKey(gridX, gridY, gridZ));
  }

  /** Baut ein Bauteil, wenn Raster frei und innerhalb der Arena. */
  public place(ownerId: string, request: BuildRequest, options: BuildOptions = {}): BuildResult {
    if (!request || !isBuildPieceType(request.type)) return { ok: false, reason: 'unbekannter-typ' };
    if (this.pieces.size >= MAX_PIECES) return { ok: false, reason: 'limit' };

    let gridX = Math.round(Number(request.gridX));
    let gridY = Math.round(Number(request.gridY));
    let gridZ = Math.round(Number(request.gridZ));

    if (!Number.isFinite(gridX) || !Number.isFinite(gridY) || !Number.isFinite(gridZ)) {
      return { ok: false, reason: 'ungueltig' };
    }

    // Mit Blickdaten rechnet der Server das Ziel selbst - exakt wie die Vorschau
    // des Clients. Ohne (brauchbare) Blickdaten - Bots, alte Clients, Unsinn in
    // der Nachricht - gilt das Feld aus der Nachricht.
    const aim = normalizeBuildAim(request.aim);
    if (aim) {
      const snapped = snapBuildTarget(request.type, aim, options.aimDistance);
      gridX = snapped.gridX;
      gridY = snapped.gridY;
      gridZ = snapped.gridZ;
    }

    if (!isGridInsideArena(gridX, gridY, gridZ)) return { ok: false, reason: 'ausserhalb' };
    if (!this.isFree(gridX, gridY, gridZ)) return { ok: false, reason: 'belegt' };

    const rotationY = normalizeRotation(Number(request.rotationY ?? 0));

    // Auf Huegeln und in Senken steht das Bauteil auf dem Boden des Feldes,
    // nicht auf dem Nullniveau - sonst schwebt eine Wand ueber dem Hang.
    const baseY = this.groundYAt(gridX, gridZ, request.type, rotationY);

    const piece = new BuildingPiece({
      id: `p${this.nextId++}`,
      type: request.type,
      gridX,
      gridY,
      gridZ,
      rotationY,
      ownerId,
      baseY,
      maxHpMultiplier: options.maxHpMultiplier,
    });

    this.pieces.set(piece.id, piece);
    this.occupancy.set(cellKey(gridX, gridY, gridZ), piece.id);

    return { ok: true, piece };
  }

  /** Schaden an dem Bauteil, das diesen Punkt enthaelt. */
  public damageAtPoint(x: number, y: number, z: number, amount: number): DamageResult {
    for (const piece of this.pieces.values()) {
      if (!pointInsidePiece(piece, getPieceConfig(piece.type), x, y, z)) continue;

      const destroyed = piece.damage(amount);
      if (destroyed) this.remove(piece.id);

      return { damaged: true, destroyed, piece };
    }

    return { damaged: false, destroyed: false };
  }

  /** Schaden an einem bestimmten Bauteil (z. B. aus einem Projektil-Raycast). */
  public damageById(id: string, amount: number): DamageResult {
    const piece = this.pieces.get(id);
    if (!piece) return { damaged: false, destroyed: false };

    const destroyed = piece.damage(amount);
    if (destroyed) this.remove(piece.id);

    return { damaged: true, destroyed, piece };
  }

  public remove(id: string): BuildingPiece | undefined {
    const piece = this.pieces.get(id);
    if (!piece) return undefined;

    this.pieces.delete(id);
    this.occupancy.delete(cellKey(piece.gridX, piece.gridY, piece.gridZ));
    return piece;
  }

  /**
   * Traegt die Struktur nach einem Verlust noch?
   *
   * Klassische Breitensuche ab allen bodennahen Bauteilen (`gridY === 0`):
   * Was ueber Kanten, Waende, Boeden und Rampen nicht mit dem Boden verbunden
   * ist, stuerzt ein. Das ist der Fortnite-Effekt - schiesst man die Stuetze
   * weg, faellt der Rest sofort.
   *
   * Die Methode entfernt die betroffenen Teile selbst und gibt sie zurueck,
   * damit der Raum Schema, NavGrid und Rapier-Collider nachziehen kann.
   */
  public collapseUnsupported(): BuildingPiece[] {
    const all = [...this.pieces.values()];
    if (all.length === 0) return [];

    const supported = new Set<string>();
    const queue: BuildingPiece[] = [];

    for (const piece of all) {
      if (piece.gridY !== 0) continue;
      supported.add(piece.id);
      queue.push(piece);
    }

    let head = 0;
    while (head < queue.length) {
      const current = queue[head++]!;

      for (const other of all) {
        if (supported.has(other.id)) continue;
        if (!this.touches(current, other)) continue;
        supported.add(other.id);
        queue.push(other);
      }
    }

    const collapsed = all.filter((piece) => !supported.has(piece.id));
    if (collapsed.length === 0) return [];

    for (const piece of collapsed) this.remove(piece.id);
    return collapsed;
  }

  /**
   * Zwei Bauteile beruehren sich so, dass sie sich gegenseitig tragen.
   *
   * - gleiche Etage, eine Zelle horizontal daneben,
   * - gleiche Spalte, eine Etage darueber/darunter,
   * - Rampen zusaetzlich diagonal eine Etage versetzt (ihre hohe Kante endet
   *   genau dort, wo die naechste Platte aufliegt).
   */
  private touches(a: BuildingPiece, b: BuildingPiece): boolean {
    const dx = Math.abs(a.gridX - b.gridX);
    const dy = Math.abs(a.gridY - b.gridY);
    const dz = Math.abs(a.gridZ - b.gridZ);

    if (dx === 0 && dz === 0 && dy === 1) return true;
    if (dy === 0 && dx + dz === 1) return true;

    if ((a.type === 'ramp' || b.type === 'ramp') && dy <= 1 && dx <= 1 && dz <= 1) {
      return dx + dz + dy === 1 || (dy === 1 && dx + dz === 1);
    }

    return false;
  }

  public clear(): void {
    this.pieces.clear();
    this.occupancy.clear();
    // `nextId` bleibt stehen: Bauteil-IDs bleiben ueber Runden hinweg eindeutig.
    // Sonst koennte ein neues Teil eine ID erben, die ein Client noch als altes
    // Modell im Cache hat - es stuende dann an der falschen Stelle.
  }

  /** Alle Bauteile als schlanke Objekte (fuer die Kollision im Raum). */
  public asPlacedPieces() {
    return this.all.map((piece) => ({
      type: piece.type,
      gridX: piece.gridX,
      gridY: piece.gridY,
      gridZ: piece.gridZ,
      rotationY: piece.rotationY,
    }));
  }
}
