import * as THREE from 'three';

import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import {
  addFoliageColliders,
  type FoliageInstance,
} from '@arena/shared/terrain/FoliageGenerator';
import type { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';

const UP = new THREE.Vector3(0, 1, 0);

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
  private readonly root = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly meshes: THREE.InstancedMesh[] = [];
  private colliderCount = 0;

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
    const palmTrunkGeometry = this.palmTrunkGeometry();
    const frondGeometry = this.frondGeometry();
    const rockGeometry = this.keep(new THREE.IcosahedronGeometry(0.5, 1));
    const grassGeometry = this.keep(new THREE.ConeGeometry(0.5, 1, 5, 1));
    const stemGeometry = this.keep(new THREE.CylinderGeometry(0.035, 0.05, 1, 4, 1));
    const bloomGeometry = this.keep(new THREE.IcosahedronGeometry(0.105, 0));

    this.buildInstances('foliage-trunk', trunkGeometry, bark, groups.trunk, terrain, 'trunk');
    this.buildInstances('foliage-canopy', canopyGeometry, leaf, groups.canopy, terrain, 'canopy');
    this.buildInstances('foliage-palm-trunk', palmTrunkGeometry, bark, groups.palmTrunk, terrain, 'palmTrunk');
    this.buildInstances('foliage-palm-frond', frondGeometry, frondMaterial, groups.palmFrond, terrain, 'frond');
    this.buildInstances('foliage-rock', rockGeometry, rock, groups.rock, terrain, 'rock');
    this.buildInstances('foliage-grass', grassGeometry, grass, groups.grass, terrain, 'grass');
    this.buildInstances('foliage-flower-stem', stemGeometry, stem, groups.flowerStem, terrain, 'flowerStem');
    this.buildInstances('foliage-flower-bloom', bloomGeometry, bloom, groups.flowerBloom, terrain, 'flowerBloom');

    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;

    this.scene.add(this.root);

    if (physics) this.colliderCount = addFoliageColliders(physics, foliage);
  }

  public get colliders(): number {
    return this.colliderCount;
  }

  public get instanceCount(): number {
    return this.meshes.reduce((sum, mesh) => sum + mesh.count, 0);
  }

  // --- Intern ------------------------------------------------------------

  /**
   * Gebogener Palmenstamm.
   *
   * Die Roehre folgt einer Kurve von der Wurzel bis zur Krone; die Biegung
   * liegt in +X und wird pro Instanz mit der Drehung mitgedreht. Eine
   * Geometrie fuer alle Palmen, keine Skelette, keine Animation.
   */
  private palmTrunkGeometry(): THREE.BufferGeometry {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.03, 0.34, 0),
      new THREE.Vector3(0.18, 0.7, 0),
      new THREE.Vector3(0.45, 1, 0),
    ]);
    return this.keep(new THREE.TubeGeometry(curve, 10, 0.12, 6, false));
  }

  /** Gekruemmter, sich verjuengender Palmwedel (entlang +Z). */
  private frondGeometry(): THREE.BufferGeometry {
    const geometry = new THREE.PlaneGeometry(0.62, 2, 1, 6);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, 0, 1);

    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let index = 0; index < position.count; index += 1) {
      const z = position.getZ(index);
      const t = THREE.MathUtils.clamp(z / 2, 0, 1);
      position.setY(index, -0.42 * t * t);
      position.setX(index, position.getX(index) * (1 - 0.55 * t));
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();

    return this.keep(geometry);
  }

  private buildInstances(
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    items: readonly FoliageInstance[],
    terrain: TerrainGenerator,
    part:
      | 'trunk'
      | 'canopy'
      | 'palmTrunk'
      | 'frond'
      | 'rock'
      | 'grass'
      | 'flowerStem'
      | 'flowerBloom'
  ): void {
    if (items.length === 0) return;

    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    mesh.name = name;
    const floral = part === 'flowerStem' || part === 'flowerBloom';
    mesh.castShadow = part !== 'grass' && !floral;
    mesh.receiveShadow = part !== 'grass' && !floral;

    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();

    let index = 0;
    let canopyToggle = 0;
    let frondToggle = 0;
    let bloomToggle = 0;
    const euler = new THREE.Euler();

    for (const item of items) {
      // `item.y` ist die absolute Standhoehe. Bei Gelaende-Pflanzen kommt sie
      // aus `generateFoliage()`, bei Plateau-Pflanzen direkt aus der Arena -
      // ein zweites Nachrechnen wuerde Palmen auf 12 m in den Boden setzen.
      const ground = item.y;
      quaternion.setFromAxisAngle(UP, THREE.MathUtils.degToRad(item.rotY));

      switch (part) {
        case 'trunk': {
          position.set(item.x, ground + item.sy / 2, item.z);
          scale.set(item.sx, item.sy, item.sz);
          break;
        }
        case 'canopy': {
          // Zwei Kronen je Baum: die untere breit, die obere schmaler.
          const lower = canopyToggle % 2 === 0;
          canopyToggle += 1;
          const spread = lower ? 4.2 : 3.0;
          const thickness = lower ? 0.34 : 0.26;
          const lift = lower ? 0.66 : 0.92;
          position.set(item.x, ground + item.sy * lift, item.z);
          scale.set(item.sx * spread, item.sy * thickness, item.sz * spread);
          break;
        }
        case 'palmTrunk': {
          // Gebogener Stamm: die Geometrie waechst von y=0 nach oben und
          // kippt dabei zur Seite. Die Standhoehe ist deshalb der Fuss.
          position.set(item.x, ground, item.z);
          scale.set(item.sx / 0.55, item.sy, item.sz / 0.55);
          break;
        }
        case 'frond': {
          const frond = frondToggle % 8;
          frondToggle += 1;
          const angle = THREE.MathUtils.degToRad(item.rotY) + (frond / 8) * Math.PI * 2;
          const bend = 0.45 * (item.sx / 0.55);
          const topX = item.x + Math.cos(THREE.MathUtils.degToRad(item.rotY)) * bend;
          const topZ = item.z - Math.sin(THREE.MathUtils.degToRad(item.rotY)) * bend;
          position.set(topX, ground + item.sy, topZ);
          // Y dann X: erst um den Stamm drehen, dann die Wedel nach unten kippen
          euler.set(-0.34 + (frond % 3) * 0.05, angle, 0, 'YXZ');
          quaternion.setFromEuler(euler);
          scale.set(1, 1, 1);
          break;
        }
        case 'rock': {
          // leicht eingesetzt: der Fels liegt auf, statt auf der Kuppe zu balancieren
          position.set(item.x, ground + item.sy * 0.3, item.z);
          scale.set(item.sx, item.sy, item.sz);
          break;
        }
        case 'flowerStem': {
          position.set(item.x, ground + item.sy / 2, item.z);
          scale.set(item.sx * 1.4, item.sy, item.sz * 1.4);
          break;
        }
        case 'flowerBloom': {
          const bloom = bloomToggle % 5;
          bloomToggle += 1;
          const angle = THREE.MathUtils.degToRad(item.rotY) + (bloom / 5) * Math.PI * 2;
          position.set(
            item.x + Math.sin(angle) * (0.12 + (bloom % 2) * 0.1) * item.sx,
            ground + item.sy * (0.82 + (bloom % 3) * 0.09),
            item.z + Math.cos(angle) * (0.12 + (bloom % 2) * 0.1) * item.sz
          );
          scale.set(item.sx * 1.2, item.sx * 1.2, item.sz * 1.2);
          if (item.color !== undefined) {
            mesh.setColorAt(index, new THREE.Color(item.color));
          }
          break;
        }
        case 'grass': {
          position.set(item.x, ground + item.sy / 2, item.z);
          scale.set(item.sx, item.sy, item.sx);
          break;
        }
        default: {
          position.set(item.x, ground, item.z);
          scale.set(1, 1, 1);
          break;
        }
      }

      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(index, matrix);
      index += 1;
    }

    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    mesh.count = index;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();

    this.root.add(mesh);
    this.meshes.push(mesh);
  }

  private material(color: number, roughness: number, metalness: number): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true });
    this.materials.push(material);
    return material;
  }

  private keep<T extends THREE.BufferGeometry>(geometry: T): T {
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
}
