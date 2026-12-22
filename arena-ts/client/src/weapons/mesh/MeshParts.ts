import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { WeaponMaterials } from './WeaponMaterials.ts';
import { TextureFactory } from '../../graphics/TextureFactory.ts';

/**
 * MeshParts - die kleinen Bausteine der Waffenmodelle.
 *
 * Aus WeaponMeshFactory ausgelagert (reines Refactoring): Kisten, Rohre,
 * Ringe, Trigger-Gehaeuse, Rails und Lueftungsschlitze.
 */

export function box(width: number, height: number, depth: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.castShadow = true;
  return mesh;
}

/**
 * Quader mit weichen Kanten.
 *
 * `radius` ist der Kantenradius; er muss kleiner als die halbe kleinste
 * Kante sein, sonst frisst die Rundung das Bauteil. Das Licht bricht sich auf
 * der Rundung - genau das laesst ein Gehaeuse wie gefraesten Stahl aussehen
 * statt wie einen Karton.
 */
export function roundedBox(
  width: number,
  height: number,
  depth: number,
  radius: number,
  material: THREE.Material,
  segments = 3
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new RoundedBoxGeometry(width, height, depth, segments, radius),
    material
  );
  mesh.castShadow = true;
  return mesh;
}

/**
 * Geschwungene Schulterstuetze.
 *
 * Das Profil wird als 2D-Kurve gezeichnet (x = laengs, y = hoch), in die
 * Breite extrudiert und mit einem Bevel versehen - Wangenauflage, Ruecken und
 * Unterseite laufen dadurch in weichen Kurven statt in Geraden.
 */
export function curvedStock(materials: WeaponMaterials): THREE.Mesh {
  const shape = new THREE.Shape();
  const x0 = 0.3;

  shape.moveTo(x0, 0.055);
  shape.quadraticCurveTo(x0 + 0.13, 0.088, x0 + 0.24, 0.058); // Wangenauflage
  shape.quadraticCurveTo(x0 + 0.31, 0.038, x0 + 0.305, -0.03); // Ruecken
  shape.quadraticCurveTo(x0 + 0.298, -0.088, x0 + 0.235, -0.092); // Kolben unten
  shape.quadraticCurveTo(x0 + 0.11, -0.128, x0 + 0.015, -0.072); // Unterseite
  shape.quadraticCurveTo(x0 - 0.012, -0.012, x0, 0.055);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 14,
  });

  // Extrusion laeuft in +Z; gedreht liegt die Dicke in X und das Profil in Z/Y.
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(0.05, 0, 0);

  const mesh = new THREE.Mesh(geometry, materials.polymer);
  mesh.castShadow = true;
  return mesh;
}

export function cylinder(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  material: THREE.Material,
  segments = 10,
  openEnded = false
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, openEnded),
    material
  );
  mesh.castShadow = true;
  // Laengsachse der Zylinder ist Y; Waffen laufen entlang -Z
  mesh.rotation.x = Math.PI / 2;
  return mesh;
}

export function torus(
  radius: number,
  tube: number,
  material: THREE.Material,
  segments = 18
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 8, segments), material);
  mesh.castShadow = true;
  return mesh;
}

export function sphere(radius: number, material: THREE.Material, segments = 10): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, segments, segments), material);
  mesh.castShadow = true;
  return mesh;
}

/**
 * Abzugsbuegel als U aus drei Stegen.
 *
 * Ein Torus war im Bild kaum zu erkennen (zu duenn, Bogen teilweise verdeckt);
 * drei Quader lesen sich als Buegel und sind aus jeder Richtung sichtbar.
 */
export function triggerGuard(material: THREE.Material, radius = 0.05, height = 0.06): THREE.Group {
  const group = new THREE.Group();

  const front = box(0.012, height, 0.012, material);
  front.position.set(0, -height / 2, -radius);
  group.add(front);

  const bottom = box(0.012, 0.012, radius * 2, material);
  bottom.position.set(0, -height, 0);
  group.add(bottom);

  const rear = box(0.012, height * 0.8, 0.012, material);
  rear.position.set(0, -height * 0.4, radius);
  group.add(rear);

  return group;
}

/**
 * Fasst mehrere Quader zu **einer** Geometrie zusammen.
 *
 * Schrauben, Luftungsschlitze und Schienenzaehne bestehen aus vielen kleinen
 * Quadern. Einzeln waeren das schnell dreissig Draw-Calls pro Waffe - gemergt
 * bleibt es einer.
 */
export function mergedBoxes(
  parts: THREE.BufferGeometry[],
  material: THREE.Material
): THREE.Mesh | null {
  if (parts.length === 0) return null;

  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!merged) return null;

  const mesh = new THREE.Mesh(merged, material);
  mesh.castShadow = true;
  return mesh;
}

/** Quader als Geometrie an einer Stelle (fuer `mergedBoxes`). */
export function boxPart(
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  geometry.translate(x, y, z);
  return geometry;
}

/**
 * Picatinny-Schiene: Grundplatte, Seitenlippen und fein gerippte Zaehne.
 *
 * Die Rippen quer auf jeder Zahnoberkante sind der Unterschied zwischen
 * "Kamm" und "Schiene" - sie brechen das Licht in kleine Streifen.
 */
export function rail(
  parent: THREE.Object3D,
  material: THREE.Material,
  y: number,
  zStart: number,
  count: number,
  width = 0.05,
  step = 0.026
): void {
  const parts: THREE.BufferGeometry[] = [];
  const center = zStart + ((count - 1) * step) / 2;
  const length = count * step;

  // Grundplatte unter den Zaehnen
  parts.push(boxPart(width, 0.012, length, 0, y - 0.008, center));

  // Seitenlippen (die Schiene hat einen Kragen)
  for (const side of [-1, 1] as const) {
    parts.push(boxPart(0.008, 0.015, length, side * (width / 2 + 0.004), y - 0.003, center));
  }

  for (let index = 0; index < count; index += 1) {
    const z = zStart + index * step;
    parts.push(boxPart(width, 0.014, 0.013, 0, y, z));

    // feine Rippen auf der Zahnoberkante
    for (const offset of [-width * 0.27, width * 0.27]) {
      parts.push(boxPart(0.006, 0.005, step * 0.55, offset, y + 0.009, z));
    }
  }

  const mesh = mergedBoxes(parts, material);
  if (mesh) parent.add(mesh);
}

/**
 * Schraubenkopf mit Schlitz an einer Gehaeuseseite.
 *
 * `axis` sagt, aus welcher Richtung der Kopf schaut; der Schlitz liegt leicht
 * ausserhalb der Flaeche, damit er nicht im Kopf verschwindet.
 */
export function screwHead(
  parent: THREE.Object3D,
  materials: WeaponMaterials,
  x: number,
  y: number,
  z: number,
  axis: 'x' | 'y' | 'z' = 'x'
): void {
  const parts: THREE.BufferGeometry[] = [];

  const head = new THREE.CylinderGeometry(0.011, 0.011, 0.008, 8);
  if (axis === 'x') head.rotateZ(Math.PI / 2);
  else if (axis === 'z') head.rotateX(Math.PI / 2);
  head.translate(x, y, z);
  parts.push(head);

  const mesh = mergedBoxes(parts, materials.steel);
  if (mesh) parent.add(mesh);

  // Schlitz: kurzer dunkler Steg auf dem Kopf
  const sign = axis === 'x' ? Math.sign(x) || 1 : 1;
  const slotParts: THREE.BufferGeometry[] = [];
  if (axis === 'x') {
    slotParts.push(boxPart(0.003, 0.013, 0.003, x + sign * 0.004, y, z));
  } else if (axis === 'y') {
    slotParts.push(boxPart(0.013, 0.003, 0.003, x, y + 0.005, z));
  } else {
    slotParts.push(boxPart(0.013, 0.003, 0.003, x, y, z + 0.004));
  }

  const slot = mergedBoxes(slotParts, materials.gunmetal);
  if (slot) parent.add(slot);
}

/**
 * Lueftungsschlitze im Laufmantel: eingelassene dunkle Schlitze mit
 * angedeuteter Metallkante.
 */
export function ventSlots(
  parent: THREE.Object3D,
  materials: WeaponMaterials,
  x: number,
  y: number,
  z: number,
  count = 3,
  step = 0.06
): void {
  const slots: THREE.BufferGeometry[] = [];
  const lips: THREE.BufferGeometry[] = [];
  const side = Math.sign(x) || 1;

  for (let index = 0; index < count; index += 1) {
    const slotZ = z - index * step;
    slots.push(boxPart(0.013, 0.016, 0.04, x, y, slotZ));
    lips.push(boxPart(0.015, 0.004, 0.045, x, y + 0.012, slotZ));
  }

  // Der Schlitz selbst ist dunkler als das Gehaeuse (Gummi), die Lippe ist Stahl
  const slotMesh = mergedBoxes(slots, materials.rubber);
  if (slotMesh) parent.add(slotMesh);
  const lipMesh = mergedBoxes(lips, materials.steel);
  if (lipMesh) lipMesh.position.x = side * 0.001;
  if (lipMesh) parent.add(lipMesh);
}
/** Hohle Laufmuendung: Aussenring plus dunkler Innenkreis. */
export function hollowMuzzle(
  parent: THREE.Object3D,
  materials: WeaponMaterials,
  z: number,
  radius: number,
  y = 0
): void {
  const ring = cylinder(radius, radius, 0.04, materials.steel, 14);
  ring.position.set(0, y, z);
  parent.add(ring);

  const bore = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.62, 14), materials.gunmetal);
  bore.position.set(0, y, z - 0.021);
  bore.rotation.y = Math.PI;
  parent.add(bore);
}

// --- Modell-Schnittstelle ------------------------------------------------

