import * as THREE from 'three';

/** Wie lange ein Einschussloch bleibt (Sekunden). */
export const DECAL_LIFETIME = 10;
/** Hoechstzahl gleichzeitig sichtbarer Einschusslöcher. */
export const MAX_DECALS = 60;

interface DecalSlot {
  position: THREE.Vector3;
  matrix: THREE.Matrix4;
  age: number;
}

/**
 * DecalBatch - alle Einschussloecher als zwei InstancedMesh.
 *
 * Ein Loch bestand vorher aus einer Gruppe mit zwei Meshes (dunkler Kreis,
 * gluehender Rand) und eigenem Material - bei 60 Loechern also 120
 * Draw-Calls fuer zwei identische Formen. Hier sind es **zwei**: ein Kreis
 * und ein Ring, deren Instanzmatrizen einmal beim Auftreffen geschrieben
 * werden (Decals bewegen sich nicht) und die nur beim Ablaufen ihre Plaetze
 * neu sortieren.
 */
export class DecalBatch {
  private readonly holes: THREE.InstancedMesh;
  private readonly rims: THREE.InstancedMesh;
  private readonly slots: DecalSlot[] = [];
  private readonly quaternion = new THREE.Quaternion();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);

  public constructor(parent: THREE.Object3D, private readonly capacity = MAX_DECALS) {
    const holeGeometry = new THREE.CircleGeometry(0.11, 12);
    const rimGeometry = new THREE.RingGeometry(0.085, 0.125, 12);
    holeGeometry.name = 'decal-hole';
    rimGeometry.name = 'decal-rim';

    const holeMaterial = new THREE.MeshBasicMaterial({
      color: 0x0b0d12,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const rimMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xffb066).multiplyScalar(1.4),
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.holes = DecalBatch.createMesh('decals-hole', holeGeometry, holeMaterial, capacity);
    this.rims = DecalBatch.createMesh('decals-rim', rimGeometry, rimMaterial, capacity);

    parent.add(this.holes, this.rims);
  }

  private static createMesh(
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    // Decals liegen fest in der Welt - kein Culling-Aerger, keine Neuberechnung
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.count = 0;
    mesh.visible = false;
    return mesh;
  }

  /** Gibt es hier schon ein Loch? (12 Schrotkugeln treffen dieselbe Stelle.) */
  public hasNear(point: THREE.Vector3, distanceSq = 0.06): boolean {
    for (const slot of this.slots) {
      if (slot.position.distanceToSquared(point) < distanceSq) return true;
    }
    return false;
  }

  /** Loch anlegen. Bei voller Liste faellt das aelteste heraus. */
  public add(point: THREE.Vector3, normal: THREE.Vector3): void {
    const matrix = new THREE.Matrix4();
    const facing = normal.lengthSq() > 1e-6 ? normal.clone().normalize() : this.up;
    this.quaternion.setFromUnitVectors(this.zAxis, facing);

    const position = point.clone().addScaledVector(facing, 0.02);
    matrix.compose(position, this.quaternion, ONE);

    if (this.slots.length >= this.capacity) {
      const oldest = this.slots.shift();
      if (oldest) this.slots.push({ position, matrix, age: oldest.age });
    } else {
      this.slots.push({ position, matrix, age: 0 });
    }

    this.writeAll();
  }

  /** Lebenszeit fortschreiben und abgelaufene Loecher freigeben. */
  public update(delta: number): void {
    let expired = false;

    for (let index = this.slots.length - 1; index >= 0; index -= 1) {
      const slot = this.slots[index]!;
      slot.age += delta;
      if (slot.age < DECAL_LIFETIME) continue;
      this.slots.splice(index, 1);
      expired = true;
    }

    if (expired) this.writeAll();
  }

  public get size(): number {
    return this.slots.length;
  }

  public dispose(): void {
    for (const mesh of [this.holes, this.rims]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
    this.slots.length = 0;
  }

  /** Alle Plaetze dicht von 0 an neu schreiben (nur bei Aenderung). */
  private writeAll(): void {
    for (let index = 0; index < this.slots.length; index += 1) {
      const slot = this.slots[index]!;
      this.holes.setMatrixAt(index, slot.matrix);
      this.rims.setMatrixAt(index, slot.matrix);
    }

    const count = this.slots.length;
    this.holes.count = count;
    this.rims.count = count;
    this.holes.visible = count > 0;
    this.rims.visible = count > 0;
    this.holes.instanceMatrix.needsUpdate = true;
    this.rims.instanceMatrix.needsUpdate = true;
  }
}

const ONE = new THREE.Vector3(1, 1, 1);
