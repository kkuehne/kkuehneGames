/**
 * TreehouseBridgeBuilder - Planken und Seilgelander der Haengebruecken.
 *
 * Jede Planke kann einzeln weggeschossen werden. Gezeichnet werden sie
 * trotzdem als **ein** `InstancedMesh`: ein Draw-Call fuer alle Planken des
 * Dorfes. `removePlank` setzt die Matrix der getroffenen Planke auf
 * Skalierung 0 - die Luecke ist sofort da, ohne einen einzigen Mesh-Umbau.
 *
 * Die Seile, Pfosten und Handlaeufe bewegen sich nie und werden je Material zu
 * einer Geometrie verschmolzen.
 *
 * Die Form folgt dem Durchhang aus `TreehouseVillage`: zwei Seilpaare links
 * und rechts, Pfosten im Takt, dazwischen einzelne Bretter mit leichter
 * Neigung.
 */

import * as THREE from 'three';

import {
  TREEHOUSE,
  type TreehouseBridge,
  type TreehousePlank,
  type TreehouseVillage,
} from '@arena/shared/world/TreehouseVillage';

import { mergeSiblingMeshes } from '../graphics/MeshMerge.ts';
import type { TreehouseMaterials } from './TreehouseMaterials.ts';

const DEG = Math.PI / 180;

/** So viele Planken liegen zwischen zwei Gelanderpfosten. */
const POST_EVERY = 4;

export class TreehouseBridgeBuilder {
  public readonly group = new THREE.Group();

  private readonly planksGroup = new THREE.Group();
  private readonly detailsGroup = new THREE.Group();
  /** Plank-ID -> Instanzindex im Planken-Mesh */
  private readonly plankIndex = new Map<string, number>();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private plankGeometry: THREE.BoxGeometry | null = null;
  private planksMesh: THREE.InstancedMesh | null = null;
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly position = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly materials: TreehouseMaterials
  ) {
    this.group.name = 'treehouse-bridges';
    this.group.add(this.planksGroup, this.detailsGroup);
    this.scene.add(this.group);
  }

  public build(village: TreehouseVillage): void {
    const first = village.planks[0];
    if (first) {
      this.plankGeometry = new THREE.BoxGeometry(
        first.halfWidth * 2,
        first.halfThick * 2,
        first.halfLength * 2
      );
      this.geometries.push(this.plankGeometry);

      const mesh = new THREE.InstancedMesh(
        this.plankGeometry,
        this.materials.woodWarm,
        village.planks.length
      );
      mesh.name = 'treehouse-bridge-planks';
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      village.planks.forEach((plank, index) => {
        this.writePlank(mesh, index, plank);
        this.plankIndex.set(plank.id, index);
      });

      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.planksGroup.add(mesh);
      this.planksMesh = mesh;
    }

    for (const bridge of village.bridges) this.buildBridge(bridge);
    mergeSiblingMeshes(this.detailsGroup);
  }

  /** Eine Planke verschwindet (Treffer, Explosion, neue Runde). */
  public removePlank(id: string): boolean {
    const index = this.plankIndex.get(id);
    const mesh = this.planksMesh;
    if (index === undefined || !mesh) return false;

    // Skalierung 0: die Instanz ist unsichtbar, der Rest der Bruecke bleibt.
    this.matrix.makeScale(0, 0, 0);
    mesh.setMatrixAt(index, this.matrix);
    mesh.instanceMatrix.needsUpdate = true;
    this.plankIndex.delete(id);
    return true;
  }

  public get plankCount(): number {
    return this.plankIndex.size;
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    for (const geometry of this.geometries) geometry.dispose();
    this.geometries.length = 0;
    this.planksMesh?.dispose();
    this.planksMesh = null;
    this.plankIndex.clear();
    this.planksGroup.clear();
    this.detailsGroup.clear();
    this.group.clear();
  }

  // --- Bau ---------------------------------------------------------------

  private buildBridge(bridge: TreehouseBridge): void {
    const yaw = TreehouseBridgeBuilder.yawOf(bridge);
    const perpX = Math.cos(yaw * DEG);
    const perpZ = -Math.sin(yaw * DEG);

    for (const side of [-1, 1] as const) {
      const offset = side * (TREEHOUSE.bridgeWidth / 2 + 0.1);
      this.addRails(bridge, offset, perpX, perpZ);
      this.addPosts(bridge, offset, perpX, perpZ);
    }
  }

  /** Lage einer Planke in die Instanzmatrix schreiben. */
  private writePlank(mesh: THREE.InstancedMesh, index: number, plank: TreehousePlank): void {
    this.euler.set(plank.rotX * DEG, plank.rotY * DEG, 0, 'YXZ');
    this.quaternion.setFromEuler(this.euler);
    this.position.set(plank.x, plank.y - plank.halfThick, plank.z);
    this.matrix.compose(this.position, this.quaternion, this.one);
    mesh.setMatrixAt(index, this.matrix);
  }

  /**
   * Zwei Seilpaare je Seite: unten am Gelander, oben als Handlauf.
   *
   * Die Seile werden Stueck fuer Stueck zwischen zwei Planken gespannt - so
   * folgen sie dem Durchhang, statt als gerade Linie darueber zu schweben.
   */
  private addRails(
    bridge: TreehouseBridge,
    offset: number,
    perpX: number,
    perpZ: number
  ): void {
    const planks = bridge.planks;
    const heights = [TREEHOUSE.railHeight * 0.5, TREEHOUSE.railHeight];

    for (const height of heights) {
      for (let index = 0; index < planks.length - 1; index += 1) {
        const a = TreehouseBridgeBuilder.railPoint(planks[index]!, offset, perpX, perpZ, height);
        const b = TreehouseBridgeBuilder.railPoint(planks[index + 1]!, offset, perpX, perpZ, height);

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const span = Math.hypot(dx, dz);
        if (span < 0.01) continue;

        const yaw = Math.atan2(dx, dz) / DEG;
        const tilt = -Math.atan2(dy, span) / DEG;
        const thickness = height > 0.9 ? 0.07 : 0.05;

        this.placeDetails(
          this.box(thickness, thickness, Math.hypot(span, dy) + 0.02),
          this.materials.rope,
          (a.x + b.x) / 2,
          (a.y + b.y) / 2,
          (a.z + b.z) / 2,
          yaw,
          tilt
        );
      }
    }
  }

  /** Gelanderpfosten im Takt der Planken. */
  private addPosts(
    bridge: TreehouseBridge,
    offset: number,
    perpX: number,
    perpZ: number
  ): void {
    const planks = bridge.planks;

    for (let index = 0; index < planks.length; index += POST_EVERY) {
      const plank = planks[index]!;
      this.placeDetails(
        this.box(0.1, TREEHOUSE.railHeight, 0.1),
        this.materials.woodDark,
        plank.x + perpX * offset,
        plank.y + TREEHOUSE.railHeight / 2,
        plank.z + perpZ * offset
      );
    }
  }

  // --- Werkzeug ----------------------------------------------------------

  private static yawOf(bridge: TreehouseBridge): number {
    return Math.atan2(bridge.to.x - bridge.from.x, bridge.to.z - bridge.from.z) / DEG;
  }

  private static railPoint(
    plank: TreehousePlank,
    offset: number,
    perpX: number,
    perpZ: number,
    height: number
  ): { x: number; y: number; z: number } {
    return {
      x: plank.x + perpX * offset,
      y: plank.y + height,
      z: plank.z + perpZ * offset,
    };
  }

  private box(width: number, height: number, depth: number): THREE.BoxGeometry {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    this.geometries.push(geometry);
    return geometry;
  }

  private placeDetails(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    rotX = 0
  ): void {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rotX * DEG, rotY * DEG, 0, 'YXZ');
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    this.detailsGroup.add(mesh);
  }
}
