/**
 * TreehouseParts - gemeinsame Bausteine der Baumhaus-Modelle.
 *
 * Die Modelle entstehen aus vielen kleinen Teilen (Bretter, Balken, Ringe).
 * Diese Klasse sammelt sie in einer Gruppe: `box()` erzeugt die Geometrie,
 * `place()` haengt sie mit Weltlage und Drehung an. Am Ende verschmilzt
 * `TreehouseBuilder` alles je Material zu einer Geometrie.
 *
 * Die Drehung folgt derselben Ordnung wie in Rapier (`rotY` aussen, `rotX`
 * innen) - so passen Optik und Collider beim Aufstieg und auf der Bruecke
 * zusammen.
 */

import * as THREE from 'three';

import type { TreehouseSite } from '@arena/shared/world/TreehouseVillage';

import type { TreehouseMaterials } from './TreehouseMaterials.ts';

const DEG = Math.PI / 180;

export class TreehouseParts {
  /** Alles, was zum Dorf gehoert - wird am Ende verschmolzen. */
  public readonly group = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor(public readonly materials: TreehouseMaterials) {}

  /** Kasten mit den angegebenen Kantenlaengen (wird beim `dispose` entsorgt). */
  public box(width: number, height: number, depth: number): THREE.BoxGeometry {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    this.geometries.push(geometry);
    return geometry;
  }

  /** Teil an Weltposition haengen. */
  public place(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    rotX = 0
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rotX * DEG, rotY * DEG, 0, 'YXZ');
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  /** Lokaler Punkt im Baumhaus-Raum als Weltkoordinate. */
  public static local(site: TreehouseSite, x: number, z: number): { x: number; z: number } {
    const angle = site.rotY * DEG;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return { x: site.x + x * cos + z * sin, z: site.z - x * sin + z * cos };
  }

  /** Geometrien freigeben, die nicht in die Verschmelzung gewandert sind. */
  public disposeGeometries(): void {
    for (const geometry of this.geometries) geometry.dispose();
    this.geometries.length = 0;
  }
}
