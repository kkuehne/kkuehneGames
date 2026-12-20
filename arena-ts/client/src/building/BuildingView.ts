import * as THREE from 'three';

import {
  BUILD_PIECE_SNAP_MS,
  getPieceConfig,
  isBuildPieceType,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import type { PlacedPiece } from '@arena/shared/building/BuildingMath';
import type { BuildingPieceSchema } from '@arena/shared/schema/GameState';

import { cellKeyOf, createPieceGroup } from './pieceMesh.ts';

/**
 * BuildingView - zeigt die platzierten Bauteile aus dem Serverzustand.
 *
 * Haelt je Bauteil ein Modell und faerbt es nach Lebenspunkten ein (heil = normal,
 * beschaedigt = roetlich). Die begehbaren Flaechen liefert placedPieces().
 */
export class BuildingView {
  private readonly groups = new Map<
    string,
    {
      group: THREE.Group;
      material: THREE.MeshStandardMaterial;
      /** Zeitpunkt (ms), an dem das Teil erschienen ist - fuer die Einrast-Animation */
      spawnedAt: number;
    }
  >();
  private readonly cells = new Set<string>();
  /** Zelle -> Typ (fuer Stuetzpunkt-Pruefung und Rampen-Erkennung) */
  private readonly types = new Map<string, BuildPieceType>();
  private cachedPlaced: PlacedPiece[] = [];
  private dirty = true;

  constructor(private readonly scene: THREE.Scene) {}

  /**
   * Mit dem Schema abgleichen: neue Modelle bauen, verschwundene entfernen.
   *
   * Rueckgabe `true`, wenn sich der Bestand geaendert hat - dann muss die
   * statische Schattenkarte neu gebacken werden.
   */
  public sync(buildings: Map<string, BuildingPieceSchema>): boolean {
    const seen = new Set<string>();
    let changed = false;

    buildings.forEach((piece, id) => {
      seen.add(id);

      if (!isBuildPieceType(piece.type)) return;

      let entry = this.groups.get(id);

      if (!entry) {
        const group = createPieceGroup(
          piece.type,
          piece.gridX,
          piece.gridY,
          piece.gridZ,
          piece.rotationY,
          piece.baseY
        );
        const material = new THREE.MeshStandardMaterial({
          color: getPieceConfig(piece.type).color,
          roughness: 0.6,
          metalness: 0.25,
          emissive: getPieceConfig(piece.type).color,
          emissiveIntensity: 0.08,
        });

        group.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.material = material;
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });

        this.scene.add(group);
        entry = { group, material, spawnedAt: performance.now() };
        // Einrast-Animation: das Teil kommt kurz kleiner zur Welt und springt
        // in 80 ms auf seine Groesse - das Auge sieht, wo es entstanden ist.
        group.scale.setScalar(0.82);
        this.groups.set(id, entry);
        this.cells.add(cellKeyOf(piece.gridX, piece.gridY, piece.gridZ));
        this.dirty = true;
        changed = true;
      }

      this.applyHealth(entry.material, piece.hp, piece.maxHp);
    });

    for (const [id, entry] of [...this.groups]) {
      if (seen.has(id)) continue;
      this.scene.remove(entry.group);
      this.disposeGroup(entry.group);
      entry.material.dispose();
      this.groups.delete(id);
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

  /**
   * Einrast-Animation fortschreiben (einmal pro Frame aufrufen).
   *
   * Frisch platzierte Teile wachsen in 80 ms von 82 % auf 100 % und werden
   * dabei kurz etwas hoeher gezogen - ein weiches "Klick" statt eines
   * ploppenden Quaders.
   */
  public update(now: number = performance.now()): void {
    for (const entry of this.groups.values()) {
      const age = now - entry.spawnedAt;

      if (age >= BUILD_PIECE_SNAP_MS) {
        if (entry.group.scale.x !== 1) entry.group.scale.setScalar(1);
        continue;
      }

      const t = Math.max(0, Math.min(1, age / BUILD_PIECE_SNAP_MS));
      // easeOutCubic von 0.82 auf 1.0
      const scale = 0.82 + 0.18 * (1 - Math.pow(1 - t, 3));
      entry.group.scale.set(scale, scale, scale);
    }
  }

  public get size(): number {
    return this.groups.size;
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
    for (const [, entry] of this.groups) {
      this.scene.remove(entry.group);
      this.disposeGroup(entry.group);
      entry.material.dispose();
    }
    this.groups.clear();
    this.cells.clear();
    this.types.clear();
    this.cachedPlaced = [];
  }

  private applyHealth(material: THREE.MeshStandardMaterial, hp: number, maxHp: number): void {
    const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
    if (ratio > 0.6) {
      material.emissiveIntensity = 0.08;
      material.color.setHex(getPieceConfig('wall').color);
    } else if (ratio > 0.3) {
      material.emissive.setHex(0xfacc15);
      material.emissiveIntensity = 0.35;
    } else {
      material.emissive.setHex(0xf87171);
      material.emissiveIntensity = 0.6;
    }
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
    });
  }
}
