/**
 * TreehouseView - alles Sichtbare und Greifbare des Baumhaus-Dorfs.
 *
 * Haelt die drei Teile zusammen:
 *
 * - `TreehouseBuilder` - Stamm, Kabine, Veranda, Dach, Krone, Rampe,
 * - `TreehouseBridgeBuilder` - Planken und Seilgelander,
 * - die Planken-Collider der lokalen Physik (dieselbe Funktion wie der Server).
 *
 * Zerstoert der Server eine Planke, kommt `bridge-plank-destroyed` an: hier
 * verschwinden Mesh **und** Collider, damit die Figur wirklich durch die
 * Luecke faellt. Beim Rundenwechsel wird die ganze Ansicht verworfen und mit
 * dem neuen Seed neu gebaut.
 */

import type * as THREE from 'three';

import type { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import {
  addTreehousePlankPhysics,
  type TreehouseCollider,
} from '@arena/shared/world/TreehousePhysics';
import type { TreehouseVillage } from '@arena/shared/world/TreehouseVillage';

import { TreehouseBridgeBuilder } from './TreehouseBridgeBuilder.ts';
import { TreehouseBuilder } from './TreehouseBuilder.ts';
import { TreehouseMaterials } from './TreehouseMaterials.ts';

export class TreehouseView {
  private readonly materials = new TreehouseMaterials();
  private builder: TreehouseBuilder | null = null;
  private bridges: TreehouseBridgeBuilder | null = null;
  private readonly colliders = new Map<string, TreehouseCollider>();

  constructor(private readonly scene: THREE.Scene) {}

  /** Dorf bauen: Modelle, Planken-Meshes und lokale Collider. */
  public build(village: TreehouseVillage, physics: PhysicsWorld | null): void {
    this.builder = new TreehouseBuilder(this.scene, this.materials);
    this.builder.build(village);

    this.bridges = new TreehouseBridgeBuilder(this.scene, this.materials);
    this.bridges.build(village);

    if (!physics) return;
    for (const [id, collider] of addTreehousePlankPhysics(physics, village)) {
      this.colliders.set(id, collider);
    }
  }

  /** Eine Planke ist zerbrochen: Mesh weg, Collider weg. */
  public removePlank(id: string, physics: PhysicsWorld | null): boolean {
    const removed = this.bridges?.removePlank(id) ?? false;
    const collider = this.colliders.get(id);
    if (collider && physics) physics.removeCollider(collider);
    this.colliders.delete(id);
    return removed;
  }

  public get plankCount(): number {
    return this.bridges?.plankCount ?? 0;
  }

  public dispose(): void {
    this.builder?.dispose();
    this.bridges?.dispose();
    this.builder = null;
    this.bridges = null;
    this.colliders.clear();
    this.materials.dispose();
  }
}
