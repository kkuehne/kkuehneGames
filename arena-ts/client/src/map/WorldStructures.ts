import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { MAP_HEIGHTS, type ArenaMap, type MapProp } from '@arena/shared/map/MapTemplates';
import type { ArenaSurface } from '@arena/shared/map/ArenaLayout';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import { TextureFactory } from '../graphics/TextureFactory.ts';

import type { WorldRenderer } from './WorldRenderer.ts';
import { isBigLandmarkPart } from './WorldRenderer.ts';
import { SHADOW_MAP_SIZE, UP } from './WorldRenderer.ts';

/**
 * WorldStructures - Teil des Welt-Renderers (aus WorldRenderer ausgelagert, gleiche Logik).
 */
export class WorldStructures {
  constructor(private readonly world: WorldRenderer) {}

  public buildBorder(map: ArenaMap): void {
    const half = map.halfSize;
    const points = [
      new THREE.Vector3(-half, 0.04, -half),
      new THREE.Vector3(half, 0.04, -half),
      new THREE.Vector3(half, 0.04, half),
      new THREE.Vector3(-half, 0.04, half),
      new THREE.Vector3(-half, 0.04, -half),
    ];

    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    this.world.geometries.push(geometry);
    const material = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.55,
    });
    this.world.materials.push(material);

    this.world.structureGroup.add(new THREE.Line(geometry, material));
  }

  /**
   * Alle Bauwerk-Boxen je Material zu einer Geometrie verschmelzen.
   *
   * Vorher bekam jede andere Steinmasse ihren eigenen `InstancedMesh` - bei
   * 378 Bloecken waren das 86 Draw-Calls fuer Ring, Boegen, Tunnel und
   * Plateau-Sockel. Jetzt entsteht pro Material **eine** Geometrie, in der die
   * Weltkoordinaten aller Bloecke schon eingebacken sind: rund eine Handvoll
   * Draw-Calls fuer die ganze Karte.
   *
   * Schatten bleiben getrennt: `castShadow` haengt an der Rolle eines Teils,
   * deshalb bekommt jede Kombination aus Material und Schattenflag ihre eigene
   * Gruppe.
   */
  public buildStructures(map: ArenaMap): void {
    const groups = new Map<
      string,
      {
        surface: ArenaSurface;
        castShadow: boolean;
        receiveShadow: boolean;
        parts: THREE.BufferGeometry[];
      }
    >();

    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3(1, 1, 1);
    const euler = new THREE.Euler();

    for (const item of map.boxes) {
      const decor = item.role === 'decor';
      // Die grossen Boegen und Bruecken werfen auch dann Schatten, wenn ein
      // einzelnes Zierteil (Goldkante, Seil) als `decor` gebuendelt wurde.
      const castShadow = !decor || isBigLandmarkPart(item.id);
      const receiveShadow = !decor;
      const key = `${item.surface}|${castShadow ? 1 : 0}|${receiveShadow ? 1 : 0}`;

      let group = groups.get(key);
      if (!group) {
        group = { surface: item.surface, castShadow, receiveShadow, parts: [] };
        groups.set(key, group);
      }

      const geometry = this.world.rawBoxGeometry(
        item.hx * 2,
        item.hy * 2,
        item.hz * 2,
        TextureFactory.tile(item.surface)
      );
      euler.set(
        THREE.MathUtils.degToRad(item.rotX),
        THREE.MathUtils.degToRad(item.rotY),
        0,
        'YXZ'
      );
      quaternion.setFromEuler(euler);
      position.set(item.x, item.y, item.z);
      matrix.compose(position, quaternion, scale);
      geometry.applyMatrix4(matrix);
      group.parts.push(geometry);
    }

    for (const group of groups.values()) {
      const merged = mergeGeometries(group.parts, false);
      for (const part of group.parts) part.dispose();
      if (!merged) continue;

      merged.computeBoundingSphere();
      this.world.geometries.push(merged);

      const mesh = new THREE.Mesh(merged, TextureFactory.material(group.surface));
      mesh.castShadow = group.castShadow;
      mesh.receiveShadow = group.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.name = `structures-${group.surface}-${group.castShadow ? 'shadow' : 'flat'}`;
      this.world.structureGroup.add(mesh);
    }
  }
}
