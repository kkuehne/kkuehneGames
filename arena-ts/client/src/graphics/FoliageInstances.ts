import * as THREE from 'three';

import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import { UP } from './FoliageBuilder.ts';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import { hashSeed, SeededRandom } from '@arena/shared/map/MapGenerator';
import {
  addFoliageColliders,
  type FoliageInstance,
} from '@arena/shared/terrain/FoliageGenerator';
import type { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import { TALL_GRASS, type TallGrassZone } from '@arena/shared/world/WorldGenerator';

import { TextureFactory } from './TextureFactory.ts';

import type { FoliageBuilder } from './FoliageBuilder.ts';


/**
 * FoliageInstances - Teil von FoliageBuilder (ausgelagert, gleiche Logik).
 */
export class FoliageInstances {
  constructor(private readonly foliage: FoliageBuilder) {}

  public buildInstances(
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

    this.foliage.root.add(mesh);
    this.foliage.meshes.push(mesh);
  }
}
