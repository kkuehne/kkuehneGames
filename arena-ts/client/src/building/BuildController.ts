import * as THREE from 'three';

import {
  GRID_SIZE,
  getPieceConfig,
  gridBase,
  gridCenter,
  isGridInsideArena,
  normalizeRotation,
  worldToGrid,
  worldToGridHeight,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';

export interface BuildTarget {
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY: number;
  insideArena: boolean;
}

/**
 * BuildController - Zustand des Baumodus.
 *
 * Kennt Modus, gewaehltes Bauteil und Drehung und rechnet aus Spielerposition und
 * Blickrichtung das Rasterfeld vor der Figur aus. Ob das Feld frei ist, entscheidet
 * der Aufrufer (GameApp kennt den Serverzustand).
 */
export class BuildController {
  public active = false;
  public pieceType: BuildPieceType = 'wall';
  public rotationY = 0;

  /** Abstand vor dem Spieler, in dem gebaut wird. */
  private static readonly REACH = GRID_SIZE * 1.15;

  public toggle(): boolean {
    this.active = !this.active;
    return this.active;
  }

  public setActive(active: boolean): void {
    this.active = active;
  }

  public selectType(type: BuildPieceType): void {
    this.pieceType = type;
    this.active = true;
  }

  /** Bauteil waehlen, ohne den Baumodus einzuschalten (Schnellbau per Rechtsklick). */
  public choose(type: BuildPieceType): void {
    this.pieceType = type;
  }

  public rotate(): void {
    this.rotationY = normalizeRotation(this.rotationY + 90);
  }

  public get pieceName(): string {
    return getPieceConfig(this.pieceType).name;
  }

  /** Rasterfeld vor der Figur, in das gebaut werden wuerde. */
  public computeTarget(position: THREE.Vector3, yaw: number): BuildTarget {
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);

    const targetX = position.x + forwardX * BuildController.REACH;
    const targetZ = position.z + forwardZ * BuildController.REACH;

    const gridX = worldToGrid(targetX);
    const gridZ = worldToGrid(targetZ);
    const gridY = worldToGridHeight(position.y);

    return {
      gridX,
      gridY,
      gridZ,
      rotationY: this.rotationY,
      insideArena: isGridInsideArena(gridX, gridY, gridZ),
    };
  }

  /** Weltkoordinate des Feldmittelpunkts (fuer Anzeige/Debug). */
  public static centerOf(gridX: number, gridY: number, gridZ: number): THREE.Vector3 {
    return new THREE.Vector3(gridCenter(gridX), gridBase(gridY), gridCenter(gridZ));
  }
}
