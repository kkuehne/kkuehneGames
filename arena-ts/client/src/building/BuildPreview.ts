import * as THREE from 'three';

import {
  BUILD_PREVIEW_LERP_MS,
  gridBase,
  gridCenter,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';

import { createPieceGroup } from './pieceMesh.ts';
import type { BuildTarget } from './BuildController.ts';

/** Farbe, wenn dort gebaut werden darf (frei, in der Arena, mit Stuetzpunkt). */
const VALID_COLOR = 0x4ade80;
/** Farbe, wenn nicht: belegt, ausserhalb der Arena oder ohne Halt. */
const INVALID_COLOR = 0xf87171;

/**
 * BuildPreview - halbtransparente Vorschau am eingerasteten Rasterfeld.
 *
 * Gruen, wenn dort gebaut werden darf, rot wenn das Feld belegt, ausserhalb der
 * Arena oder ohne Stuetzpunkt ist. Die Vorschau **springt** nicht mehr von
 * Rasterpunkt zu Rasterpunkt, sondern zieht in 60 ms weich nach (exponentielles
 * Lerp): beim Laufen und Schwenken wirkt das Bauen dadurch fluessig statt
 * ruckelnd. Das Modell selbst wird nur neu gebaut, wenn sich Typ oder Drehung
 * aendern.
 */
export class BuildPreview {
  private readonly ghostMaterial: THREE.MeshStandardMaterial;
  private mesh: THREE.Group | null = null;
  private signature = '';
  /** Zielposition des aktuellen Rasterfeldes */
  private readonly desired = new THREE.Vector3();
  /** Liegt die Vorschau schon an einer Position? (sonst einmal hart setzen) */
  private placed = false;

  constructor(private readonly scene: THREE.Scene) {
    this.ghostMaterial = new THREE.MeshStandardMaterial({
      color: VALID_COLOR,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      emissive: VALID_COLOR,
      emissiveIntensity: 0.5,
    });
  }

  public setVisible(visible: boolean): void {
    if (this.mesh) this.mesh.visible = visible;
    // Beim naechsten Einblenden direkt am Zielfeld stehen, nicht quer durch
    // die Arena gleiten.
    if (!visible) this.placed = false;
  }

  /**
   * Vorschau an das Zielfeld setzen und weich dorthin ziehen.
   *
   * `deltaSeconds` ist die Frame-Zeit; der Lerp rechnet mit einer festen
   * Zeitkonstante (`BUILD_PREVIEW_LERP_MS`), damit die Vorschau bei 30 und bei
   * 144 fps gleich schnell ankommt.
   */
  public update(
    type: BuildPieceType,
    target: BuildTarget,
    valid: boolean,
    deltaSeconds = 1 / 60
  ): void {
    const signature = `${type}|${target.rotationY}`;

    if (signature !== this.signature) {
      this.signature = signature;
      this.rebuild(type, target);
    }

    if (!this.mesh) return;

    this.desired.set(
      gridCenter(target.gridX),
      gridBase(target.gridY) + target.baseY,
      gridCenter(target.gridZ)
    );

    if (!this.placed) {
      this.mesh.position.copy(this.desired);
      this.placed = true;
    } else {
      const delta = Math.max(0, Math.min(0.25, deltaSeconds)) * 1000;
      const alpha = 1 - Math.exp(-delta / BUILD_PREVIEW_LERP_MS);
      this.mesh.position.lerp(this.desired, alpha);
    }

    const color = valid ? VALID_COLOR : INVALID_COLOR;
    this.ghostMaterial.color.setHex(color);
    this.ghostMaterial.emissive.setHex(color);
    // Ungueltig ist etwas blasser und pulsiert leicht - man sieht das Nein auch
    // im Augenwinkel, ohne dass es blendet.
    this.ghostMaterial.opacity = valid ? 0.42 : 0.3;
    this.ghostMaterial.emissiveIntensity = valid ? 0.5 : 0.75;

    this.mesh.visible = true;
  }

  public dispose(): void {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.disposeGroup(this.mesh);
      this.mesh = null;
    }
    this.ghostMaterial.dispose();
  }

  private rebuild(type: BuildPieceType, target: BuildTarget): void {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.disposeGroup(this.mesh);
    }

    const group = createPieceGroup(
      type,
      target.gridX,
      target.gridY,
      target.gridZ,
      target.rotationY,
      target.baseY
    );
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.material = this.ghostMaterial;
      child.castShadow = false;
      child.receiveShadow = false;
    });

    this.scene.add(group);
    this.mesh = group;
    // Neues Modell: beim naechsten update() sofort auf das Zielfeld setzen
    this.placed = false;
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      // Material ist geteilt (ghostMaterial) und wird in dispose() entsorgt
    });
  }
}
