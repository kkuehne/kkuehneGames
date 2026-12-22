import * as THREE from 'three';

import { FoliageGeometries } from './FoliageGeometries.ts';
import { FoliageInstances } from './FoliageInstances.ts';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import { hashSeed, SeededRandom } from '@arena/shared/map/MapGenerator';
import {
  addFoliageColliders,
  type FoliageInstance,
} from '@arena/shared/terrain/FoliageGenerator';
import type { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import { TALL_GRASS, type TallGrassZone } from '@arena/shared/world/WorldGenerator';

import { TextureFactory } from './TextureFactory.ts';

export const UP = new THREE.Vector3(0, 1, 0);

/**
 * FoliageBuilder - Baeume, Felsen und Grasbueschel der Landschaft.
 *
 * Die Liste kommt aus `generateFoliage()` (shared) und ist auf Server und
 * Client identisch. Gezeichnet wird je Art ein `THREE.InstancedMesh`:
 *
 * - **Baum**: Stamm (Zylinder) plus zwei Kronen (Icosaeder, unten breit,
 *   oben schmal) - dieselbe Bauweise wie die Deckung im `WorldRenderer`.
 * - **Fels**: Dodecaeder, leicht in den Hang gesetzt, damit er aufliegt.
 * - **Gras**: kleine Kegel, reine Deko, kein Schatten, kein Collider.
 *
 * Grosse Objekte (Baumstaemme, Felsbrocken) bekommen ueber
 * `addFoliageColliders()` echte Rapier-Collider - der Server baut dieselben,
 * damit Schuesse und Bot-Wege zur Darstellung passen.
 */
export class FoliageBuilder {
  public readonly root = new THREE.Group();
  public readonly geometries: THREE.BufferGeometry[] = [];
  public readonly materials: THREE.Material[] = [];
  public readonly meshes: THREE.InstancedMesh[] = [];
  public colliderCount = 0;
  /** Gemeinsame Wind-Zeit aller Gras-Materialien (Sekunden) */
  public readonly windTime = { value: 0 };

  constructor(private readonly scene: THREE.Scene) {}

  public build(
    map: ArenaMap,
    terrain: TerrainGenerator,
    foliage: readonly FoliageInstance[],
    physics?: PhysicsWorld | null
  ): void {
    if (foliage.length === 0) return;

    const groups = {
      trunk: foliage.filter((item) => item.kind === 'tree'),
      canopy: foliage.filter((item) => item.kind === 'tree').flatMap((item) => [item, item]),
      palmTrunk: foliage.filter((item) => item.kind === 'palm'),
      palmFrond: foliage
        .filter((item) => item.kind === 'palm')
        .flatMap((item) => [item, item, item, item, item, item, item, item]),
      rock: foliage.filter((item) => item.kind === 'rock'),
      grass: foliage.filter((item) => item.kind === 'grass'),
      flowerStem: foliage.filter((item) => item.kind === 'flower'),
      flowerBloom: foliage
        .filter((item) => item.kind === 'flower')
        .flatMap((item) => [item, item, item, item, item]),
    };

    const bark = this.material(0x4b3627, 0.9, 0.02);
    const leaf = this.material(0x2f6b3a, 0.88, 0.02);
    const rock = this.material(0x737983, 0.94, 0.05);
    const grass = this.material(0x5d8a44, 0.92, 0.0);
    const stem = this.material(0x3f7f38, 0.9, 0.0);
    const bloom = this.material(0xffffff, 0.72, 0.02);
    const frondMaterial = this.material(0x4f9f3a, 0.82, 0.02);
    frondMaterial.side = THREE.DoubleSide;

    const trunkGeometry = this.keep(new THREE.CylinderGeometry(0.5, 0.62, 1, 7, 1));
    const canopyGeometry = this.keep(new THREE.IcosahedronGeometry(0.5, 0));
    const palmTrunkGeometry = this.foliageGeometries.palmTrunkGeometry();
    const frondGeometry = this.foliageGeometries.frondGeometry();
    const rockGeometry = this.keep(new THREE.IcosahedronGeometry(0.5, 1));
    const grassGeometry = this.keep(new THREE.ConeGeometry(0.5, 1, 5, 1));
    const stemGeometry = this.keep(new THREE.CylinderGeometry(0.035, 0.05, 1, 4, 1));
    const bloomGeometry = this.keep(new THREE.IcosahedronGeometry(0.105, 0));

    this.foliageInstances.buildInstances('foliage-trunk', trunkGeometry, bark, groups.trunk, terrain, 'trunk');
    this.foliageInstances.buildInstances('foliage-canopy', canopyGeometry, leaf, groups.canopy, terrain, 'canopy');
    this.foliageInstances.buildInstances('foliage-palm-trunk', palmTrunkGeometry, bark, groups.palmTrunk, terrain, 'palmTrunk');
    this.foliageInstances.buildInstances('foliage-palm-frond', frondGeometry, frondMaterial, groups.palmFrond, terrain, 'frond');
    this.foliageInstances.buildInstances('foliage-rock', rockGeometry, rock, groups.rock, terrain, 'rock');
    this.foliageInstances.buildInstances('foliage-grass', grassGeometry, grass, groups.grass, terrain, 'grass');
    this.foliageInstances.buildInstances('foliage-flower-stem', stemGeometry, stem, groups.flowerStem, terrain, 'flowerStem');
    this.foliageInstances.buildInstances('foliage-flower-bloom', bloomGeometry, bloom, groups.flowerBloom, terrain, 'flowerBloom');

    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;

    this.scene.add(this.root);

    if (physics) this.colliderCount = addFoliageColliders(physics, foliage);
  }

  /**
   * Hohes Gras: dichte, gekreuzte Bueschel in den Zonen der Welt.
   *
   * Die Zonen kommen aus `generateOpenWorld()` (shared) und sind damit auf
   * Server und Client dieselben - das Gras, das man sieht, ist genau das
   * Gras, in dem man getarnt ist. Verteilt werden die Bueschel mit einem
   * `THREE.InstancedMesh`: ein Draw-Call fuer die ganze Welt.
   *
   * Jedes Bueschel ist rund 1,25 m hoch, besteht aus zwei gekreuzten Ebenen
   * mit Alpha-Ausschnitt und wiegt sich im Vertex-Shader (`onBeforeCompile`).
   * Kein Collider, kein Schatten - reine Optik und Versteck.
   */
  public buildTallGrass(
    seed: number,
    zones: readonly TallGrassZone[],
    terrain: TerrainGenerator
  ): void {
    if (zones.length === 0) return;

    const random = new SeededRandom(hashSeed(seed, 6123));
    const items: { x: number; y: number; z: number; rotY: number; width: number; height: number }[] = [];

    for (const zone of zones) {
      const area = Math.PI * zone.radius * zone.radius;
      const wanted = Math.max(
        28,
        Math.min(340, Math.round(area * TALL_GRASS.tuftsPerSquareMeter))
      );

      let placed = 0;
      for (let attempt = 0; attempt < wanted * 3 && placed < wanted; attempt += 1) {
        const angle = random.range(0, Math.PI * 2);
        // sqrt verteilt die Bueschel gleichmaessig auf der Kreisflaeche;
        // 0.88 haelt sie sicher innerhalb der getarnten Zone.
        const distance = Math.sqrt(random.range(0, 1)) * zone.radius * 0.88;
        const x = zone.x + Math.cos(angle) * distance;
        const z = zone.z + Math.sin(angle) * distance;

        const ground = terrain.getHeightAt(x, z);
        if (ground < TALL_GRASS.minGroundHeight - 0.4) continue;
        if (terrain.getSlopeAt(x, z) > TALL_GRASS.maxSlope + 0.25) continue;

        items.push({
          x,
          y: ground,
          z,
          rotY: random.range(0, 360),
          width: random.range(0.75, 1.35),
          height: TALL_GRASS.height * random.range(0.84, 1.14),
        });
        placed += 1;
      }
    }

    if (items.length === 0) return;

    const mesh = new THREE.InstancedMesh(
      this.foliageGeometries.crossedBladeGeometry(),
      this.foliageGeometries.tallGrassMaterial(),
      items.length
    );
    mesh.name = 'foliage-tall-grass';
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const color = new THREE.Color();

    items.forEach((item, index) => {
      quaternion.setFromAxisAngle(UP, THREE.MathUtils.degToRad(item.rotY));
      position.set(item.x, item.y, item.z);
      scale.set(item.width, item.height, item.width);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(index, matrix);

      // Leichte Farbstreuung: manche Bueschel sind saftiger, andere trockener.
      const tint = 0.82 + ((index * 37) % 23) / 100;
      color.setRGB(tint * 0.94, tint, tint * 0.86);
      mesh.setColorAt(index, color);
    });

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();

    this.root.add(mesh);
    this.meshes.push(mesh);
    this.scene.add(this.root);
  }

  /** Wind weiterdrehen (Delta in Sekunden). */
  public update(delta: number): void {
    this.windTime.value += delta;
  }

  public get colliders(): number {
    return this.colliderCount;
  }

  public get instanceCount(): number {
    return this.meshes.reduce((sum, mesh) => sum + mesh.count, 0);
  }

  public material(color: number, roughness: number, metalness: number): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true });
    this.materials.push(material);
    return material;
  }

  public keep<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  public dispose(): void {
    this.scene.remove(this.root);
    this.root.clear();

    for (const mesh of this.meshes) mesh.dispose();
    this.meshes.length = 0;

    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.colliderCount = 0;
  }

  private readonly foliageGeometries = new FoliageGeometries(this);
  private readonly foliageInstances = new FoliageInstances(this);


}
