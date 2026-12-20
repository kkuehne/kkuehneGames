import * as THREE from 'three';

import {
  getPieceConfig,
  gridBase,
  gridCenter,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import {
  BUILD_AIM_DISTANCE,
  snapBuildTarget,
  type BuildAim,
  type BuildNeighbourhood,
} from '@arena/shared/building/BuildSnapping';
import { pieceGroundHeight, type TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

export interface BuildTarget {
  gridX: number;
  gridY: number;
  gridZ: number;
  /** Drehung, mit der gebaut wird (Rampe an der Abbruchkante dreht sich selbst) */
  rotationY: number;
  /** Gelaendehoehe unter dem Feld (0 auf flachem Grund) */
  baseY: number;
  insideArena: boolean;
  /** true = Rampe rastet eine Etage tiefer ein (Blick steil nach unten) */
  rampDown: boolean;
}

/**
 * BuildController - Zustand des Baumodus.
 *
 * Kennt Modus, gewaehltes Bauteil und Drehung und rechnet aus Spielerposition und
 * Blickrichtung das Rasterfeld vor der Figur aus. Ob das Feld frei ist, entscheidet
 * der Aufrufer (GameApp kennt den Serverzustand).
 *
 * Das Einrasten selbst liegt in `shared/building/BuildSnapping.ts` - dieselbe
 * Funktion benutzt der Server, damit Vorschau und Bauteil nicht auseinanderlaufen.
 */
export class BuildController {
  public active = false;
  public pieceType: BuildPieceType = 'wall';
  public rotationY = 0;
  /** Landschaft der aktuellen Karte - fuer die Standhoehe der Vorschau */
  public terrain: TerrainGenerator | null = null;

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

  /**
   * Blickdaten fuer das Snapping.
   *
   * `pitch` kommt aus dem InputController und zaehlt dort positiv nach unten;
   * die gemeinsame Funktion rechnet positiv nach oben.
   */
  public computeAim(position: THREE.Vector3, yaw: number, pitch: number): BuildAim {
    return {
      feetX: position.x,
      feetY: position.y,
      feetZ: position.z,
      yaw,
      pitchUp: -pitch,
    };
  }

  /** Rasterfeld, in das gebaut werden wuerde (Vorschau und Bauteil). */
  public computeTarget(
    position: THREE.Vector3,
    yaw: number,
    pitch = 0,
    /** Bau-Reichweite in Metern (Bau-Rucksack: +2 m) */
    reach: number = BUILD_AIM_DISTANCE,
    /** Rampen in der Naehe (fuer das Einrasten am oberen Rampenende) */
    neighbourhood?: BuildNeighbourhood
  ): BuildTarget {
    const snapped = snapBuildTarget(
      this.pieceType,
      this.computeAim(position, yaw, pitch),
      reach,
      neighbourhood
    );
    // Die abwaerts gerichtete Rampe bringt ihre Drehung selbst mit, sonst gilt
    // die vom Spieler gewaehlte (R / Rechtsklick).
    const rotationY = normalizeRotation(snapped.rotationY ?? this.rotationY);
    const baseY = this.terrain
      ? pieceGroundHeight(this.terrain, this.pieceType, snapped.gridX, snapped.gridZ, rotationY)
      : 0;

    return {
      gridX: snapped.gridX,
      gridY: snapped.gridY,
      gridZ: snapped.gridZ,
      rotationY,
      baseY,
      insideArena: snapped.insideArena,
      rampDown: snapped.rampDown,
    };
  }

  /** Weltkoordinate des Feldmittelpunkts (fuer Anzeige/Debug). */
  public static centerOf(gridX: number, gridY: number, gridZ: number, baseY = 0): THREE.Vector3 {
    return new THREE.Vector3(gridCenter(gridX), gridBase(gridY) + baseY, gridCenter(gridZ));
  }
}
