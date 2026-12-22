import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { MAP_HEIGHTS, type ArenaMap, type MapProp } from '@arena/shared/map/MapTemplates';
import type { ArenaSurface } from '@arena/shared/map/ArenaLayout';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import { TextureFactory } from '../graphics/TextureFactory.ts';

import type { WorldRenderer } from './WorldRenderer.ts';
import { matches } from './WorldRenderer.ts';
import { SHADOW_MAP_SIZE, UP } from './WorldRenderer.ts';

/**
 * WorldProps - Teil des Welt-Renderers (aus WorldRenderer ausgelagert, gleiche Logik).
 */
export class WorldProps {
  constructor(private readonly world: WorldRenderer) {}

  public buildProps(map: ArenaMap): void {
    const rockMaterial = this.world.material(0x707a86, 0.94, 0.05, true);
    const barkMaterial = this.world.material(0x4b3627, 0.9, 0.02, true);
    const leafMaterial = this.world.material(0x2f6b3a, 0.85, 0.02, true);
    const bushMaterial = this.world.material(0x3a7344, 0.9, 0.02, true);
    const barrelMaterial = this.world.material(0x93a1ad, 0.38, 0.78, false);

    // Einheitsgeometrien - die Groesse steckt in der Matrix
    const rockGeometry = this.world.keep(new THREE.DodecahedronGeometry(0.5, 0));
    const trunkGeometry = this.world.keep(new THREE.CylinderGeometry(0.5, 0.62, 1, 7, 1));
    const canopyGeometry = this.world.keep(new THREE.IcosahedronGeometry(0.5, 0));
    const bushGeometry = this.world.keep(new THREE.IcosahedronGeometry(0.5, 0));
    const barrelGeometry = this.world.keep(new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 1));

    const rockMesh = this.instancedMesh('props-rock', rockGeometry, rockMaterial, map);
    const trunkMesh = this.instancedMesh('props-tree', trunkGeometry, barkMaterial, map);
    const leafMesh = this.instancedMesh('props-leaf', canopyGeometry, leafMaterial, map, 2);
    const bushMesh = this.instancedMesh('props-bush', bushGeometry, bushMaterial, map);
    const barrelMesh = this.instancedMesh('props-barrel', barrelGeometry, barrelMaterial, map);

    // Kisten und Container behalten ihre Welt-UVs - sie sind alle gleich gross
    const crateProps = map.props.filter((prop) => prop.kind === 'crate');
    const containerProps = map.props.filter((prop) => prop.kind === 'container');
    const crateMesh = this.sizedPropsMesh('props-crate', crateProps, TextureFactory.material('wood'));
    const containerMesh = this.sizedPropsMesh(
      'props-container',
      containerProps,
      TextureFactory.material('metal')
    );

    const counts = {
      rock: 0,
      tree: 0,
      leaf: 0,
      bush: 0,
      barrel: 0,
      crate: 0,
      container: 0,
    };

    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();

    const place = (
      mesh: THREE.InstancedMesh | null,
      index: number,
      prop: MapProp,
      sx: number,
      sy: number,
      sz: number,
      y: number
    ): void => {
      if (!mesh) return;
      position.set(prop.x, y, prop.z);
      quaternion.setFromAxisAngle(UP, THREE.MathUtils.degToRad(prop.rotY));
      scale.set(sx, sy, sz);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(index, matrix);
    };

    for (const prop of map.props) {
      // Deckung und Deko stehen auf der Landschaft, nicht auf dem Nullniveau.
      const ground = this.world.groundAt(prop.x, prop.z);

      switch (prop.kind) {
        case 'rock': {
          place(rockMesh, counts.rock, prop, prop.sx, prop.sy, prop.sz, ground + prop.y);
          counts.rock += 1;
          break;
        }
        case 'tree': {
          place(trunkMesh, counts.tree, prop, prop.sx, prop.sy, prop.sz, ground + prop.sy / 2);
          counts.tree += 1;

          // Zwei Kronen: unten breit, oben schmaler - billiger als ein Modell
          place(leafMesh, counts.leaf, prop, prop.sx * 4.2, prop.sy * 0.34, prop.sz * 4.2, ground + prop.sy * 0.66);
          counts.leaf += 1;
          place(leafMesh, counts.leaf, prop, prop.sx * 3.0, prop.sy * 0.26, prop.sz * 3.0, ground + prop.sy * 0.92);
          counts.leaf += 1;
          break;
        }
        case 'bush': {
          place(bushMesh, counts.bush, prop, prop.sx, prop.sy, prop.sz, ground + prop.y);
          counts.bush += 1;
          break;
        }
        case 'barrel': {
          place(barrelMesh, counts.barrel, prop, prop.sx, prop.sy, prop.sz, ground + prop.y);
          counts.barrel += 1;
          break;
        }
        case 'crate':
        case 'container': {
          const mesh = prop.kind === 'crate' ? crateMesh : containerMesh;
          if (!mesh) break;
          const index = prop.kind === 'crate' ? counts.crate : counts.container;
          position.set(prop.x, ground + prop.y, prop.z);
          quaternion.setFromAxisAngle(UP, THREE.MathUtils.degToRad(prop.rotY));
          scale.set(1, 1, 1);
          matrix.compose(position, quaternion, scale);
          mesh.setMatrixAt(index, matrix);
          if (prop.kind === 'crate') counts.crate += 1;
          else counts.container += 1;
          break;
        }
      }
    }

    for (const mesh of [rockMesh, trunkMesh, leafMesh, bushMesh, barrelMesh]) {
      if (mesh && mesh.count > 0 && mesh.instanceMatrix) mesh.instanceMatrix.needsUpdate = true;
    }
    for (const mesh of [crateMesh, containerMesh]) {
      if (mesh && mesh.count > 0 && mesh.instanceMatrix) mesh.instanceMatrix.needsUpdate = true;
    }

    // Nicht benutzte Instanz-Puffer wieder abhaengen (InstancedMesh mit count 0)
    for (const mesh of [
      rockMesh,
      trunkMesh,
      leafMesh,
      bushMesh,
      barrelMesh,
      crateMesh,
      containerMesh,
    ]) {
      if (!mesh) continue;
      if (mesh.count === 0) {
        this.world.propGroup.remove(mesh);
        this.world.instanced.splice(this.world.instanced.indexOf(mesh), 1);
        continue;
      }
      mesh.computeBoundingSphere();
    }
  }

  /** Ein InstancedMesh fuer eine Prop-Art mit Platz fuer alle Instanzen. */
  public instancedMesh(
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    map: ArenaMap,
    perProp = 1
  ): THREE.InstancedMesh | null {
    const count = map.props.reduce((sum, prop) => sum + (matches(name, prop) ? perProp : 0), 0);
    if (count === 0) return null;

    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.world.propGroup.add(mesh);
    this.world.instanced.push(mesh);
    return mesh;
  }

  /** Kisten/Container: gleiche Masse, echte Welt-UVs. */
  public sizedPropsMesh(
    name: string,
    props: readonly MapProp[],
    material: THREE.Material
  ): THREE.InstancedMesh | null {
    const sample = props[0];
    if (!sample) return null;

    const geometry = this.world.boxGeometry(
      sample.sx,
      sample.sy,
      sample.sz,
      TextureFactory.tile(sample.surface)
    );
    const mesh = new THREE.InstancedMesh(geometry, material, props.length);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.world.propGroup.add(mesh);
    this.world.instanced.push(mesh);
    return mesh;
  }
}
