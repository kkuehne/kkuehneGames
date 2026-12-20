import * as THREE from 'three';

import { getPieceConfig, type BuildPieceType } from '@arena/shared/building/BuildingConfig';

import { createPieceGroup } from './pieceMesh.ts';
import type { BuildTarget } from './BuildController.ts';

/**
 * BuildPreview - halbtransparente Vorschau am eingerasteten Rasterfeld.
 *
 * Gruen, wenn dort gebaut werden darf, rot wenn das Feld belegt oder ausserhalb
 * der Arena ist. Das Modell wird erst neu gebaut, wenn sich Typ, Feld oder
 * Drehung aendern - nicht in jedem Frame.
 */
export class BuildPreview {
  private readonly ghostMaterial: THREE.MeshStandardMaterial;
  private mesh: THREE.Group | null = null;
  private signature = '';

  constructor(private readonly scene: THREE.Scene) {
    this.ghostMaterial = new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      emissive: 0x4ade80,
      emissiveIntensity: 0.5,
    });
  }

  public setVisible(visible: boolean): void {
    if (this.mesh) this.mesh.visible = visible;
  }

  /** Vorschau an das Zielfeld setzen. */
  public update(type: BuildPieceType, target: BuildTarget, valid: boolean): void {
    const signature = `${type}|${target.gridX}|${target.gridY}|${target.gridZ}|${target.rotationY}|${target.baseY}`;

    if (signature !== this.signature) {
      this.signature = signature;
      this.rebuild(type, target);
    }

    const color = valid ? 0x4ade80 : 0xf87171;
    this.ghostMaterial.color.setHex(color);
    this.ghostMaterial.emissive.setHex(color);

    if (this.mesh) this.mesh.visible = true;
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

    // Zusaetzliche Kante, damit die Form auch bei wenig Licht lesbar ist
    const config = getPieceConfig(type);
    void config;

    this.scene.add(group);
    this.mesh = group;
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.dispose();
      // Material ist geteilt (ghostMaterial) und wird in dispose() entsorgt
    });
  }
}
