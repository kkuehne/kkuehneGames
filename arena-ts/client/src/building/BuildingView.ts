import * as THREE from 'three';

import {
  isBuildPieceType,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import type { PlacedPiece } from '@arena/shared/building/BuildingMath';
import type { BuildingPieceSchema } from '@arena/shared/schema/GameState';

import { cellKeyOf } from './pieceMesh.ts';
import { PieceBatch, type PieceStage } from './PieceBatch.ts';

/**
 * BuildingView - zeigt die platzierten Bauteile aus dem Serverzustand.
 *
 * Die Darstellung selbst liegt in `PieceBatch` (ein `InstancedMesh` je
 * Bauteilart und Schadensstufe). Hier bleibt die Buchfuehrung: welche Zelle
 * ist belegt, welcher Typ steht wo, welche Teile sind begehbar - und der
 * Abgleich mit dem Schema.
 */
export class BuildingView {
  private readonly batch: PieceBatch;
  /** Bauteile, die aktuell dargestellt werden */
  private readonly ids = new Set<string>();
  private readonly cells = new Set<string>();
  /** Zelle -> Typ (fuer Stuetzpunkt-Pruefung und Rampen-Erkennung) */
  private readonly types = new Map<string, BuildPieceType>();
  private cachedPlaced: PlacedPiece[] = [];
  private dirty = true;

  public constructor(scene: THREE.Scene) {
    this.batch = new PieceBatch(scene);
  }

  /**
   * Mit dem Schema abgleichen: neue Teile anlegen, verschwundene entfernen.
   *
   * Rueckgabe `true`, wenn sich der Bestand geaendert hat - dann muss die
   * statische Schattenkarte neu gebacken werden.
   */
  public sync(buildings: Map<string, BuildingPieceSchema>): boolean {
    const seen = new Set<string>();
    const now = performance.now();
    let changed = false;

    buildings.forEach((piece, id) => {
      seen.add(id);
      if (!isBuildPieceType(piece.type)) return;

      const stage = stageFor(piece.hp, piece.maxHp);
      if (this.batch.upsert(
        id,
        piece.type,
        piece.gridX,
        piece.gridY,
        piece.gridZ,
        piece.rotationY,
        piece.baseY,
        stage,
        now
      )) {
        changed = true;
      }

      if (!this.ids.has(id)) {
        this.ids.add(id);
        this.dirty = true;
      }
    });

    for (const id of [...this.ids]) {
      if (seen.has(id)) continue;
      this.batch.remove(id);
      this.ids.delete(id);
      this.dirty = true;
      changed = true;
    }

    if (this.dirty) {
      this.cells.clear();
      this.types.clear();
      buildings.forEach((piece) => {
        if (!isBuildPieceType(piece.type)) return;
        const key = cellKeyOf(piece.gridX, piece.gridY, piece.gridZ);
        this.cells.add(key);
        this.types.set(key, piece.type);
      });
      this.dirty = false;
    }

    return changed;
  }

  /** Einrast-Animation fortschreiben (einmal pro Frame aufrufen). */
  public update(now: number = performance.now()): void {
    this.batch.update(now);
  }

  public get size(): number {
    return this.batch.size;
  }

  /** Ist dieses Rasterfeld schon belegt? */
  public isCellOccupied(gridX: number, gridY: number, gridZ: number): boolean {
    return this.cells.has(cellKeyOf(gridX, gridY, gridZ));
  }

  /** Typ des Bauteils in dieser Zelle (null = leer). */
  public pieceTypeAt(gridX: number, gridY: number, gridZ: number): BuildPieceType | null {
    return this.types.get(cellKeyOf(gridX, gridY, gridZ)) ?? null;
  }

  /**
   * Etage einer Rampe in dieser Saeule (null = keine).
   *
   * Damit rastet die Bodenplatte am oberen Rampenende auf `gridY + 1` ein -
   * dieselbe Abfrage benutzt der Server.
   */
  public rampLevelAt(gridX: number, gridZ: number): number | null {
    let best: number | null = null;

    this.types.forEach((type, key) => {
      if (type !== 'ramp') return;
      const parts = key.split(',');
      if (Number(parts[0]) !== gridX || Number(parts[2]) !== gridZ) return;
      const level = Number(parts[1]);
      if (best === null || level > best) best = level;
    });

    return best;
  }

  /** Alle Bauteile als Kollisionsdaten (fuer Laufen und Hochklettern). */
  public placedPieces(): PlacedPiece[] {
    return this.cachedPlaced;
  }

  /** Muss nach jeder Aenderung des Schemas aufgerufen werden. */
  public refreshCollisionCache(buildings: Map<string, BuildingPieceSchema>): void {
    const placed: PlacedPiece[] = [];

    buildings.forEach((piece) => {
      if (!isBuildPieceType(piece.type)) return;
      placed.push({
        type: piece.type as BuildPieceType,
        gridX: piece.gridX,
        gridY: piece.gridY,
        gridZ: piece.gridZ,
        rotationY: piece.rotationY,
      });
    });

    this.cachedPlaced = placed;
  }

  public dispose(): void {
    this.batch.dispose();
    this.ids.clear();
    this.cells.clear();
    this.types.clear();
    this.cachedPlaced = [];
  }
}

/**
 * Schadensstufe aus dem Lebensverhaeltnis - dieselben Grenzen wie vorher
 * (heil > 60 %, beschädigt > 30 %, sonst kritisch). Die Farbe kommt aus dem
 * Material der Stufe, nicht aus dem Einzelteil.
 */
function stageFor(hp: number, maxHp: number): PieceStage {
  const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
  if (ratio > 0.6) return 'healthy';
  if (ratio > 0.3) return 'damaged';
  return 'critical';
}
