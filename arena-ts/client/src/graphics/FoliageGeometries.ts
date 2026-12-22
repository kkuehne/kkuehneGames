import * as THREE from 'three';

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

import type { FoliageBuilder } from './FoliageBuilder.ts';


/**
 * FoliageGeometries - Teil von FoliageBuilder (ausgelagert, gleiche Logik).
 */
export class FoliageGeometries {
  constructor(private readonly foliage: FoliageBuilder) {}

  /**
   * Zwei gekreuzte Ebenen als ein Bueschel.
   *
   * Der Ursprung liegt am Boden (y = 0), die Spitze bei y = 1 - so skaliert
   * die Instanz nur noch mit der gewuenschten Hoehe. Die Normalen zeigen nach
   * oben, damit das Gras wie die Wiese darunter von der Sonne beleuchtet wird
   * und nicht als dunkle Wand im Gegenlicht steht.
   */
  public crossedBladeGeometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const uvs: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    const half = 0.5;

    for (const angle of [0, Math.PI / 2]) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const base = positions.length / 3;

      const corners: Array<[number, number]> = [
        [-half, 0],
        [half, 0],
        [half, 1],
        [-half, 1],
      ];

      for (const [x, y] of corners) {
        positions.push(x * cos, y, x * sin);
        normals.push(0, 1, 0);
      }

      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);

    return this.foliage.keep(geometry);
  }

  /**
   * Material der Grasbueschel mit Wind im Vertex-Shader.
   *
   * `onBeforeCompile` haengt nur ein paar Zeilen in den Standard-Shader: die
   * Spitze (`position.y`) schwingt mit zwei ueberlagerten Sinuswellen, deren
   * Phase aus der Instanzposition kommt. Dadurch bewegt sich jede Wiese
   * leicht versetzt, ohne dass pro Frame eine Matrix angefasst wird. Die
   * Uniform `uWindTime` ist ein geteiltes Objekt und wird in `update()`
   * weitergedreht.
   */
  public tallGrassMaterial(): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({
      map: TextureFactory.tallGrassMap(),
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.92,
      metalness: 0,
      // Gras soll im Schatten der Baeume nicht schwarz werden
      emissive: new THREE.Color(0x0d2410),
      emissiveIntensity: 0.35,
    });

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = this.foliage.windTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uWindTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec2 windRoot = vec2(instanceMatrix[3].x, instanceMatrix[3].z);
          #else
            vec2 windRoot = vec2(0.0);
          #endif
          float windHeight = clamp(position.y, 0.0, 1.0);
          float windPhase = uWindTime * 1.35 + windRoot.x * 0.32 + windRoot.y * 0.24;
          float windSway = sin(windPhase) * 0.55 + sin(windPhase * 1.73 + 1.1) * 0.22;
          transformed.x += windSway * 0.16 * windHeight * windHeight;
          transformed.z += cos(windPhase * 0.77) * 0.11 * windHeight * windHeight;`
        );
    };
    material.customProgramCacheKey = () => 'arena-tall-grass-wind';

    this.foliage.materials.push(material);
    return material;
  }

  /**
   * Gebogener Palmenstamm.
   *
   * Die Roehre folgt einer Kurve von der Wurzel bis zur Krone; die Biegung
   * liegt in +X und wird pro Instanz mit der Drehung mitgedreht. Eine
   * Geometrie fuer alle Palmen, keine Skelette, keine Animation.
   */
  public palmTrunkGeometry(): THREE.BufferGeometry {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0.03, 0.34, 0),
      new THREE.Vector3(0.18, 0.7, 0),
      new THREE.Vector3(0.45, 1, 0),
    ]);
    return this.foliage.keep(new THREE.TubeGeometry(curve, 10, 0.12, 6, false));
  }

  /** Gekruemmter, sich verjuengender Palmwedel (entlang +Z). */
  public frondGeometry(): THREE.BufferGeometry {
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

    return this.foliage.keep(geometry);
  }
}
