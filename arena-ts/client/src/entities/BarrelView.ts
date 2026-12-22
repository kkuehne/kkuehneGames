/**
 * BarrelView - zeichnet die server-autoritativen Explosiv-Faesser.
 *
 * Die Positionen kommen aus dem Colyseus-Schema (`state.barrels`), die
 * Simulation laeuft auf dem Server in Rapier. Der Client interpoliert nur und
 * spiegelt jeden Fass-Koerper als kinematischen Zylinder in seine lokale
 * Physik - so laeuft die eigene Figur nicht durch ein Fass hindurch.
 *
 * Gezeichnet wird mit vier `InstancedMesh` (Korpus, zwei Baender, Warnstreifen,
 * Deckel). Vorher hatte jedes Fass eine eigene Gruppe aus fuenf Meshes: bei
 * 16 Faessern waren das 80 Meshes und 80 Draw-Calls. Jetzt sind es vier
 * Draw-Calls fuer alle Faesser der Karte, unabhaengig von ihrer Zahl.
 */

import * as THREE from 'three';

import type { PhysicsWorld, DynamicBodyHandle } from '@arena/shared/physics/PhysicsWorld';
import type { Barrel, GameState } from '@arena/shared/schema/GameState';
import { BARREL } from '@arena/shared/world/Barrels';

interface BarrelEntry {
  readonly id: string;
  readonly target: THREE.Vector3;
  readonly targetQuaternion: THREE.Quaternion;
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  body: DynamicBodyHandle | null;
}

/** Startgroesse der Instanzpuffer (waechst bei Bedarf). */
const INITIAL_CAPACITY = 32;

const UP = new THREE.Vector3(0, 1, 0);
const FLAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

export class BarrelView {
  private readonly root = new THREE.Group();
  private readonly entries = new Map<string, BarrelEntry>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly bodyGeometry: THREE.CylinderGeometry;
  private readonly bandGeometry: THREE.TorusGeometry;
  private readonly capGeometry: THREE.CylinderGeometry;

  private readonly bodyMaterial: THREE.MeshStandardMaterial;
  private readonly bandMaterial: THREE.MeshStandardMaterial;
  private readonly stripeMaterial: THREE.MeshStandardMaterial;

  /** Lokale Lagen der Teile im Fass-Raum - einmal berechnet, immer kopiert. */
  private readonly partMatrices: THREE.Matrix4[] = [];
  private readonly scratch = new THREE.Matrix4();
  private readonly barrelMatrix = new THREE.Matrix4();
  private readonly one = new THREE.Vector3(1, 1, 1);

  private bodyMesh: THREE.InstancedMesh | null = null;
  private bandMesh: THREE.InstancedMesh | null = null;
  private capMesh: THREE.InstancedMesh | null = null;
  private stripeMesh: THREE.InstancedMesh | null = null;
  private capacity = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly physics: PhysicsWorld | null
  ) {
    this.root.name = 'explosive-barrels';
    this.scene.add(this.root);

    this.bodyGeometry = new THREE.CylinderGeometry(BARREL.radius, BARREL.radius, BARREL.halfHeight * 2, 16, 1);
    this.bandGeometry = new THREE.TorusGeometry(BARREL.radius + 0.015, 0.055, 6, 18);
    this.capGeometry = new THREE.CylinderGeometry(BARREL.radius * 0.92, BARREL.radius * 0.92, 0.08, 16, 1);

    this.bodyMaterial = new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      roughness: 0.42,
      metalness: 0.35,
    });
    this.bandMaterial = new THREE.MeshStandardMaterial({
      color: 0x2b2b2b,
      roughness: 0.5,
      metalness: 0.6,
    });
    this.stripeMaterial = new THREE.MeshStandardMaterial({
      color: 0xffc94d,
      emissive: new THREE.Color(0xff9f1c),
      emissiveIntensity: 0.55,
      roughness: 0.4,
      metalness: 0.2,
    });

    this.geometries.push(this.bodyGeometry, this.bandGeometry, this.capGeometry);
    this.materials.push(this.bodyMaterial, this.bandMaterial, this.stripeMaterial);

    // Teile im Fass-Raum: Korpus und Deckel in der Mitte, Baender oben/unten,
    // Warnstreifen knapp ueber der Mitte (wie in der alten Gruppenbauweise).
    const half = BARREL.halfHeight;
    this.partMatrices.push(
      // Korpus
      new THREE.Matrix4(),
      // Band unten (Torus liegt flach, deshalb um 90 Grad gedreht)
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, -0.48 * half, 0),
        FLAT,
        new THREE.Vector3(1, 1, 1)
      ),
      // Band oben
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, 0.48 * half, 0),
        FLAT,
        new THREE.Vector3(1, 1, 1)
      ),
      // Warnstreifen (leicht groesser, damit er nicht im Band verschwindet)
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, 0.1, 0),
        FLAT,
        new THREE.Vector3(1.015, 1.015, 1.015)
      ),
      // Deckel
      new THREE.Matrix4().compose(
        new THREE.Vector3(0, half + 0.01, 0),
        new THREE.Quaternion(),
        new THREE.Vector3(1, 1, 1)
      )
    );
  }

  /** Jeden Frame aus dem Schema synchronisieren. */
  public update(state: GameState, delta: number): void {
    const seen = new Set<string>();

    state.barrels.forEach((barrel: Barrel, key: string) => {
      seen.add(key);
      let entry = this.entries.get(key);
      if (!entry) entry = this.create(key, barrel);
      if (!entry) return;

      entry.target.set(barrel.x, barrel.y, barrel.z);
      entry.targetQuaternion.set(barrel.qx, barrel.qy, barrel.qz, barrel.qw);

      // Schnell genug fuer Physik, weich genug gegen 30-Hz-Patches
      const blend = 1 - Math.exp(-14 * Math.max(0.001, delta));
      entry.position.lerp(entry.target, blend);
      entry.quaternion.slerp(entry.targetQuaternion, blend);

      if (entry.body && this.physics) {
        this.physics.moveKinematicBody(
          entry.body,
          entry.position.x,
          entry.position.y,
          entry.position.z
        );
      }
    });

    for (const [key, entry] of [...this.entries]) {
      if (seen.has(key)) continue;
      this.remove(key, entry);
    }

    this.writeInstances();
  }

  private create(id: string, barrel: Barrel): BarrelEntry {
    const entry: BarrelEntry = {
      id,
      target: new THREE.Vector3(barrel.x, barrel.y, barrel.z),
      targetQuaternion: new THREE.Quaternion(barrel.qx, barrel.qy, barrel.qz, barrel.qw),
      position: new THREE.Vector3(barrel.x, barrel.y, barrel.z),
      quaternion: new THREE.Quaternion(barrel.qx, barrel.qy, barrel.qz, barrel.qw),
      body: null,
    };

    if (this.physics) {
      entry.body = this.physics.addKinematicCylinder({
        x: barrel.x,
        y: barrel.y - BARREL.halfHeight,
        z: barrel.z,
        radius: BARREL.radius,
        halfHeight: BARREL.halfHeight,
        kind: 'barrel',
        ownerId: id,
      });
    }

    this.entries.set(id, entry);
    this.ensureCapacity(this.entries.size);
    return entry;
  }

  private remove(id: string, entry: BarrelEntry): void {
    if (entry.body && this.physics) this.physics.removeBody(entry.body);
    this.entries.delete(id);
  }

  /** Instanzmatrizen aus den interpolierten Fass-Lagen schreiben. */
  private writeInstances(): void {
    const count = this.entries.size;
    if (count === 0 || !this.bodyMesh || !this.bandMesh || !this.capMesh || !this.stripeMesh) return;

    let index = 0;
    for (const entry of this.entries.values()) {
      this.barrelMatrix.compose(entry.position, entry.quaternion, this.one);

      this.scratch.multiplyMatrices(this.barrelMatrix, this.partMatrices[0]!);
      this.bodyMesh.setMatrixAt(index, this.scratch);

      this.scratch.multiplyMatrices(this.barrelMatrix, this.partMatrices[1]!);
      this.bandMesh.setMatrixAt(index * 2, this.scratch);

      this.scratch.multiplyMatrices(this.barrelMatrix, this.partMatrices[2]!);
      this.bandMesh.setMatrixAt(index * 2 + 1, this.scratch);

      this.scratch.multiplyMatrices(this.barrelMatrix, this.partMatrices[3]!);
      this.stripeMesh.setMatrixAt(index, this.scratch);

      this.scratch.multiplyMatrices(this.barrelMatrix, this.partMatrices[4]!);
      this.capMesh.setMatrixAt(index, this.scratch);

      index += 1;
    }

    this.bodyMesh.count = count;
    this.bandMesh.count = count * 2;
    this.capMesh.count = count;
    this.stripeMesh.count = count;

    this.bodyMesh.instanceMatrix.needsUpdate = true;
    this.bandMesh.instanceMatrix.needsUpdate = true;
    this.capMesh.instanceMatrix.needsUpdate = true;
    this.stripeMesh.instanceMatrix.needsUpdate = true;
  }

  /** Puffer fuer alle Faesser anlegen bzw. verdoppeln. */
  private ensureCapacity(needed: number): void {
    if (needed <= this.capacity) return;

    let capacity = Math.max(INITIAL_CAPACITY, this.capacity);
    while (capacity < needed) capacity *= 2;
    this.capacity = capacity;

    for (const mesh of [this.bodyMesh, this.bandMesh, this.capMesh, this.stripeMesh]) {
      if (mesh) {
        mesh.removeFromParent();
        mesh.dispose();
      }
    }

    // Faesser rollen und fliegen - bei statischer Schattenkarte kein Wurf
    this.bodyMesh = this.makeMesh('barrel-bodies', this.bodyGeometry, this.bodyMaterial, capacity);
    this.bandMesh = this.makeMesh('barrel-bands', this.bandGeometry, this.bandMaterial, capacity * 2);
    this.capMesh = this.makeMesh('barrel-caps', this.capGeometry, this.bandMaterial, capacity);
    this.stripeMesh = this.makeMesh('barrel-stripes', this.bandGeometry, this.stripeMaterial, capacity);

    this.root.add(this.bodyMesh, this.bandMesh, this.capMesh, this.stripeMesh);
  }

  private makeMesh(
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.frustumCulled = false;
    return mesh;
  }

  public get count(): number {
    return this.entries.size;
  }

  public dispose(): void {
    for (const [key, entry] of [...this.entries]) this.remove(key, entry);
    this.scene.remove(this.root);
    this.root.clear();

    for (const mesh of [this.bodyMesh, this.bandMesh, this.capMesh, this.stripeMesh]) {
      mesh?.dispose();
    }
    this.bodyMesh = null;
    this.bandMesh = null;
    this.capMesh = null;
    this.stripeMesh = null;
    this.capacity = 0;

    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
  }
}

/** Nur fuer Pruefungen: Fassmitte in Weltkoordinaten. */
export function barrelCenter(barrel: Barrel): THREE.Vector3 {
  return new THREE.Vector3(barrel.x, barrel.y, barrel.z);
}

/** Konstante fuer Tests: Fass steht aufrecht (Einheitsquaternion). */
export const BARREL_UP = UP;
