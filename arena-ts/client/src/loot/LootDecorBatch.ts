import * as THREE from 'three';

/** Griff auf einen belegten Deko-Platz. */
export interface LootDecorHandle {
  readonly index: number;
  /** Kennung gegen Platz-Wiederverwendung (alte Figuren duerfen nichts loeschen) */
  readonly token: number;
}

interface DecorSlot {
  token: number;
  active: boolean;
  /** Seltenheitsfarbe (schon mit dem HDR-Faktor der alten Materialien) */
  color: THREE.Color;
}

/** Wie viele Loot-Ringe gleichzeitig passen. */
const CAPACITY = 96;

/**
 * LootDecorBatch - Bodenring und Lichtkegel aller Loot-Items instanziert.
 *
 * Jedes Item hatte seinen eigenen Ring (Kreisflaeche in Seltenheitsfarbe) und
 * seinen eigenen Lichtkegel - zwei Meshes plus zwei Materialien je Stueck. Bei
 * einem Gefecht liegen schnell dreissig Drops herum, also sechzig Draw-Calls
 * fuer zwei Formen, die ueberall gleich aussehen.
 *
 * Hier gibt es genau **zwei** `InstancedMesh`. Die Lage steht fest (der Ring
 * liegt auf dem Boden, der Kegel 40 cm darueber), nur das Pulsieren wandert in
 * die Instanzfarbe: beide Materialien mischen additiv, also wirkt
 * `Farbe x Puls` genau wie vorher `Farbe` bei wechselnder Deckkraft. Damit
 * schreibt der Frame nur zwei kleine Farbpuffer statt sechzig Materialien.
 */
export class LootDecorBatch {
  private readonly rings: THREE.InstancedMesh;
  private readonly halos: THREE.InstancedMesh;
  private readonly slots: DecorSlot[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly flat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -Math.PI / 2
  );
  private readonly tint = new THREE.Color();
  private nextToken = 1;
  private cursor = 0;
  private used = 0;

  public constructor(parent: THREE.Object3D) {
    const ringGeometry = new THREE.RingGeometry(0.32, 0.52, 28);
    const haloGeometry = new THREE.ConeGeometry(0.3, 0.8, 16, 1, true);

    const ringMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const haloMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.rings = LootDecorBatch.mesh('loot-rings', ringGeometry, ringMaterial);
    this.halos = LootDecorBatch.mesh('loot-halos', haloGeometry, haloMaterial);
    parent.add(this.rings, this.halos);

    for (let index = 0; index < CAPACITY; index += 1) {
      this.slots.push({ token: 0, active: false, color: new THREE.Color() });
      // Unbelegte Plaetze auf Null skalieren - sonst stapeln sich alle Ringe
      // im Weltursprung.
      this.rings.setMatrixAt(index, ZERO_MATRIX);
      this.halos.setMatrixAt(index, ZERO_MATRIX);
    }
    this.rings.instanceMatrix.needsUpdate = true;
    this.halos.instanceMatrix.needsUpdate = true;
  }

  /** Deko fuer ein Item anlegen; Pose wird sofort geschrieben. */
  public attach(position: THREE.Vector3, color: number, hdr = 1.45): LootDecorHandle {
    const index = this.freeSlot();
    const slot = this.slots[index]!;

    slot.token = this.nextToken++;
    slot.active = true;
    slot.color.set(color).multiplyScalar(hdr);
    this.used += 1;

    // Ring auf den Boden, Kegel 40 cm darueber - wie die alten Kinder der Gruppe
    this.matrix.compose(this.position.set(position.x, position.y + 0.03, position.z), this.flat, ONE);
    this.rings.setMatrixAt(index, this.matrix);
    this.rings.setColorAt(index, slot.color);
    this.rings.instanceMatrix.needsUpdate = true;

    this.matrix.compose(this.position.set(position.x, position.y + 0.4, position.z), this.quaternion.identity(), ONE);
    this.halos.setMatrixAt(index, this.matrix);
    this.halos.setColorAt(index, slot.color);
    this.halos.instanceMatrix.needsUpdate = true;
    this.markDirty();

    return { index, token: slot.token };
  }

  /**
   * Puls setzen (0,35 bis 0,75 wie die alte Deckkraft des Rings).
   *
   * Ring: Farbe x Puls. Kegel: sehr dezent, gut ein Zehntel davon.
   */
  public setPulse(handle: LootDecorHandle, pulse: number): void {
    const slot = this.slots[handle.index];
    if (!slot || !slot.active || slot.token !== handle.token) return;

    this.tint.copy(slot.color).multiplyScalar(pulse);
    this.rings.setColorAt(handle.index, this.tint);

    this.tint.copy(slot.color).multiplyScalar(0.05 + pulse * 0.08);
    this.halos.setColorAt(handle.index, this.tint);
    this.markDirty();
  }

  /** Item weg: Platz leeren (Instanz auf Null skaliert) und freigeben. */
  public remove(handle: LootDecorHandle): void {
    const slot = this.slots[handle.index];
    if (!slot || !slot.active || slot.token !== handle.token) return;

    slot.active = false;
    this.used = Math.max(0, this.used - 1);
    this.rings.setMatrixAt(handle.index, ZERO_MATRIX);
    this.halos.setMatrixAt(handle.index, ZERO_MATRIX);
    this.rings.instanceMatrix.needsUpdate = true;
    this.halos.instanceMatrix.needsUpdate = true;
  }

  public get size(): number {
    return this.used;
  }

  public dispose(): void {
    for (const mesh of [this.rings, this.halos]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
    this.slots.length = 0;
  }

  // --- intern ------------------------------------------------------------

  /** Freien Platz nehmen; ist alles voll, faellt der aelteste weg. */
  private freeSlot(): number {
    for (let offset = 0; offset < CAPACITY; offset += 1) {
      const index = (this.cursor + offset) % CAPACITY;
      const slot = this.slots[index]!;
      if (slot.active) continue;
      this.cursor = (index + 1) % CAPACITY;
      return index;
    }

    const index = this.cursor;
    this.cursor = (index + 1) % CAPACITY;
    return index;
  }

  private markDirty(): void {
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
    if (this.halos.instanceColor) this.halos.instanceColor.needsUpdate = true;
  }

  private static mesh(
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    mesh.name = name;
    // Ringe liegen fest in der Welt - Matrizen aendern sich nur beim Ablegen
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.count = CAPACITY;
    return mesh;
  }
}

const ONE = new THREE.Vector3(1, 1, 1);
const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
