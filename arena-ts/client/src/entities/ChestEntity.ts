import * as THREE from 'three';

import type { LootChestSchema } from '@arena/shared/schema/GameState';

/**
 * ChestEntity - der Zustand einer Loot-Truhe.
 *
 * Die Truhe selbst besitzt kein Mesh mehr: alle Truhen der Karte zeichnet der
 * `ChestBatch` mit wenigen `InstancedMesh` (siehe `loot/ChestBatch.ts`).
 * Hier bleibt, was sich pro Truhe unterscheidet - Lage, Groesse, Stufe und der
 * weiche Deckelweg beim Oeffnen.
 */

/** Aufklapp-Winkel des Deckels (Radiant, negativ = nach hinten). */
const LID_OPEN_ANGLE = -2.05;

/** Scharnier des Deckels im Truhen-Raum. */
const LID_PIVOT = new THREE.Matrix4().makeTranslation(0, 0.6, -0.4);

export class ChestEntity {
  public readonly id: string;
  /** Goldene Truhe (Turmspitze): groesser, goldene Baender, Leuchtfeuer. */
  public readonly golden: boolean;
  public readonly x: number;
  public readonly y: number;
  public readonly z: number;
  /** Grundmatrix: Position, Drehung und Groesse (goldene Truhen sind 20 % groesser) */
  public readonly matrix = new THREE.Matrix4();

  private readonly lidPivot = new THREE.Matrix4();
  private readonly scratch = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly scale: THREE.Vector3;

  private opened = false;
  private angle = 0;
  private targetAngle = 0;

  constructor(id: string, schema: LootChestSchema) {
    this.id = id;
    this.x = schema.x;
    this.y = schema.y;
    this.z = schema.z;

    this.golden = schema.tier === 'golden';
    const size = this.golden ? 1.2 : 1;
    this.scale = new THREE.Vector3(size, size, size);
    this.quaternion.setFromAxisAngle(this.up, schema.ry);
    this.matrix.compose(new THREE.Vector3(schema.x, schema.y, schema.z), this.quaternion, this.scale);

    this.setOpened(schema.isOpened, true);
  }

  public get isOpened(): boolean {
    return this.opened;
  }

  /** Zustand aus dem Server uebernehmen (Deckel faehrt weich auf/zu). */
  public setOpened(opened: boolean, immediate = false): void {
    this.opened = opened;
    this.targetAngle = opened ? LID_OPEN_ANGLE : 0;
    if (immediate) this.angle = this.targetAngle;
  }

  /**
   * Deckel fortschreiben. Rueckgabe `true`, wenn sich der Winkel bewegt hat -
   * nur dann muss der Batch die Instanzmatrix neu schreiben.
   */
  public advance(delta: number): boolean {
    if (Math.abs(this.angle - this.targetAngle) <= 0.001) return false;
    this.angle += (this.targetAngle - this.angle) * Math.min(1, delta * 9);
    return true;
  }

  /** Deckelmatrix (Basis * Scharnier * Drehung) in `out` schreiben. */
  public lidMatrix(out: THREE.Matrix4): void {
    this.lidPivot.copy(LID_PIVOT);
    this.lidPivot.multiply(this.scratch.makeRotationX(this.angle));
    out.multiplyMatrices(this.matrix, this.lidPivot);
  }

  /** Lage eines Punkts ueber der Truhe (Leuchtfeuer) in `out` schreiben. */
  public pointAbove(out: THREE.Matrix4, height: number): void {
    this.scratch.makeTranslation(0, height, 0);
    out.multiplyMatrices(this.matrix, this.scratch);
  }
}
