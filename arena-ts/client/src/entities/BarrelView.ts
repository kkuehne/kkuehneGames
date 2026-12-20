/**
 * BarrelView - zeichnet die server-autoritativen Explosiv-Faesser.
 *
 * Die Positionen kommen aus dem Colyseus-Schema (`state.barrels`), die
 * Simulation laeuft auf dem Server in Rapier. Der Client interpoliert nur und
 * spiegelt jeden Fass-Koerper als kinematischen Zylinder in seine lokale
 * Physik - so laeuft die eigene Figur nicht durch ein Fass hindurch.
 */

import * as THREE from 'three';

import type { PhysicsWorld, DynamicBodyHandle } from '@arena/shared/physics/PhysicsWorld';
import type { Barrel, GameState } from '@arena/shared/schema/GameState';
import { BARREL } from '@arena/shared/world/Barrels';

interface BarrelEntry {
  readonly id: string;
  readonly group: THREE.Group;
  readonly target: THREE.Vector3;
  readonly targetQuaternion: THREE.Quaternion;
  body: DynamicBodyHandle | null;
}

const UP = new THREE.Vector3(0, 1, 0);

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
      entry.group.position.lerp(entry.target, blend);
      entry.group.quaternion.slerp(entry.targetQuaternion, blend);

      if (entry.body && this.physics) {
        this.physics.moveKinematicBody(
          entry.body,
          entry.group.position.x,
          entry.group.position.y,
          entry.group.position.z
        );
      }
    });

    for (const [key, entry] of [...this.entries]) {
      if (seen.has(key)) continue;
      this.remove(key, entry);
    }
  }

  private create(id: string, barrel: Barrel): BarrelEntry {
    const group = new THREE.Group();
    group.name = `barrel-${id}`;
    group.position.set(barrel.x, barrel.y, barrel.z);

    const body = new THREE.Mesh(this.bodyGeometry, this.bodyMaterial);
    // Faesser rollen und fliegen - bei statischer Schattenkarte kein Wurf
    body.castShadow = false;
    body.receiveShadow = true;
    group.add(body);

    for (const y of [-0.48, 0.48]) {
      const band = new THREE.Mesh(this.bandGeometry, this.bandMaterial);
      band.rotation.x = Math.PI / 2;
      band.position.y = y * BARREL.halfHeight;
      group.add(band);
    }

    // Gelber Warnstreifen in der Mitte (leuchtet schwach ueber Bloom)
    const stripe = new THREE.Mesh(this.bandGeometry, this.stripeMaterial);
    stripe.rotation.x = Math.PI / 2;
    stripe.position.y = 0.1;
    stripe.scale.setScalar(1.015);
    group.add(stripe);

    const cap = new THREE.Mesh(this.capGeometry, this.bandMaterial);
    cap.position.y = BARREL.halfHeight + 0.01;
    group.add(cap);

    this.root.add(group);

    let handle: DynamicBodyHandle | null = null;
    if (this.physics) {
      handle = this.physics.addKinematicCylinder({
        x: barrel.x,
        y: barrel.y - BARREL.halfHeight,
        z: barrel.z,
        radius: BARREL.radius,
        halfHeight: BARREL.halfHeight,
        kind: 'barrel',
        ownerId: id,
      });
    }

    const entry: BarrelEntry = {
      id,
      group,
      target: new THREE.Vector3(barrel.x, barrel.y, barrel.z),
      targetQuaternion: new THREE.Quaternion(barrel.qx, barrel.qy, barrel.qz, barrel.qw),
      body: handle,
    };
    this.entries.set(id, entry);
    return entry;
  }

  private remove(id: string, entry: BarrelEntry): void {
    this.root.remove(entry.group);
    entry.group.clear();
    if (entry.body && this.physics) this.physics.removeBody(entry.body);
    this.entries.delete(id);
  }

  public get count(): number {
    return this.entries.size;
  }

  public dispose(): void {
    for (const [key, entry] of [...this.entries]) this.remove(key, entry);
    this.scene.remove(this.root);
    this.root.clear();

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
