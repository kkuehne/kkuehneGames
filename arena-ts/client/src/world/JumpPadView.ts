import * as THREE from 'three';

import type { JumpPad } from '@arena/shared/movement/JumpPads';

/**
 * JumpPadView - alle Sprungpads der Karte als zwei InstancedMeshes.
 *
 * Vorher trug jedes Pad eine eigene Gruppe mit Ring und Kern: bei 15 Pads
 * waren das 30 Meshes und 30 Draw-Calls fuer zwei Geometrien, die sich nur in
 * Position und Groesse unterscheiden. Jetzt zeichnet **ein** `InstancedMesh`
 * alle Ringe, ein zweites alle Kerne - zwei Draw-Calls fuer die ganze Karte.
 *
 * Das Pulsieren schreibt nur die Instanzmatrizen neu (15 x 2), nicht die
 * Geometrie; die Materialien bleiben geteilt und unveraendert.
 */
export class JumpPadView {
  public readonly root = new THREE.Group();

  private readonly ringGeometry: THREE.TorusGeometry;
  private readonly coreGeometry: THREE.CylinderGeometry;
  private readonly ringMaterial: THREE.MeshStandardMaterial;
  private readonly coreMaterial: THREE.MeshStandardMaterial;

  private readonly rings: THREE.InstancedMesh;
  private readonly cores: THREE.InstancedMesh;

  private readonly pads: readonly JumpPad[];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly flat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -Math.PI / 2
  );

  constructor(pads: readonly JumpPad[]) {
    this.pads = pads;
    this.root.name = 'jump-pads';

    this.ringGeometry = new THREE.TorusGeometry(1, 0.16, 8, 28);
    this.coreGeometry = new THREE.CylinderGeometry(0.55, 0.9, 0.25, 16);

    // Leuchtender Ring plus warmer Kern - unveraendert gegenueber der alten
    // Einzelbauweise, nur eben geteilt statt pro Pad kopiert.
    this.ringMaterial = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: new THREE.Color(0x22d3ee),
      emissiveIntensity: 1.6,
      roughness: 0.3,
      metalness: 0.2,
    });
    this.coreMaterial = new THREE.MeshStandardMaterial({
      color: 0xffd27a,
      emissive: new THREE.Color(0xffb347),
      emissiveIntensity: 1.2,
      roughness: 0.4,
      metalness: 0.1,
    });

    const count = Math.max(1, pads.length);
    this.rings = new THREE.InstancedMesh(this.ringGeometry, this.ringMaterial, count);
    this.cores = new THREE.InstancedMesh(this.coreGeometry, this.coreMaterial, count);
    this.rings.name = 'jump-pad-rings';
    this.cores.name = 'jump-pad-cores';
    for (const mesh of [this.rings, this.cores]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.count = pads.length;
      this.root.add(mesh);
    }
  }

  /** Puls fortschreiben - nur die Instanzmatrizen aendern sich. */
  public update(time: number): void {
    const ringPulse = 0.85 + Math.sin(time * 2.4) * 0.15;
    const corePulse = 0.8 + Math.sin(time * 3.1) * 0.25;

    for (let index = 0; index < this.pads.length; index += 1) {
      const pad = this.pads[index]!;
      const ringScale = (pad.radius / 2.4) * ringPulse;

      this.position.set(pad.x, pad.y + 0.14, pad.z);
      this.scale.set(ringScale, ringScale, ringScale);
      this.matrix.compose(this.position, this.flat, this.scale);
      this.rings.setMatrixAt(index, this.matrix);

      this.position.set(pad.x, pad.y + 0.24, pad.z);
      this.scale.set(1, corePulse, 1);
      this.matrix.compose(this.position, this.quaternion.identity(), this.scale);
      this.cores.setMatrixAt(index, this.matrix);
    }

    if (this.pads.length === 0) return;
    this.rings.instanceMatrix.needsUpdate = true;
    this.cores.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.root.removeFromParent();
    this.root.clear();
    this.rings.dispose();
    this.cores.dispose();
    this.ringGeometry.dispose();
    this.coreGeometry.dispose();
    this.ringMaterial.dispose();
    this.coreMaterial.dispose();
  }
}
