import * as THREE from 'three';

import type { RigMaterialClass } from './RigMaterials.ts';

/**
 * Hilfsmittel fuer die Puffer von `RigBatch`.
 *
 * `BatchedMesh` kopiert beim `addGeometry` alle Attribute in **eine** Puffer-
 * familie und verlangt dafuer, dass alle Geometrien dieselben Attribute
 * besitzen. Figur-Teile kommen aus `BoxGeometry`/`CylinderGeometry`/
 * `SphereGeometry` (position, normal, uv) - die Vertex-Farbe fehlt noch, sie
 * traegt die Skin- und Glow-Farbe. `prepareGeometry` ergaenzt sie einmalig.
 *
 * Die Startgroessen sind absichtlich grosszuegig: eine Figur belegt rund 24
 * cloth-, 8 metal- und 3 glow-Teile. Acht Figuren passen ohne Nachbestellung;
 * darueber hinaus verdoppelt `RigBatch` den Puffer (einmaliger Neuaufbau).
 */

/** Puffergroesse einer Klasse. */
export interface BatchCapacity {
  instances: number;
  vertices: number;
  indices: number;
}

export type RigBatchCapacity = Record<RigMaterialClass, BatchCapacity>;

export const DEFAULT_CAPACITY: RigBatchCapacity = {
  cloth: { instances: 512, vertices: 64_000, indices: 128_000 },
  trim: { instances: 256, vertices: 16_000, indices: 32_000 },
  metal: { instances: 192, vertices: 24_000, indices: 48_000 },
  glow: { instances: 128, vertices: 12_000, indices: 24_000 },
  ring: { instances: 64, vertices: 8_000, indices: 16_000 },
};

export function vertexCount(geometry: THREE.BufferGeometry): number {
  return geometry.getAttribute('position').count;
}

export function indexCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  return index ? index.count : vertexCount(geometry);
}

/** Vertex-Farbe ergaenzen (weiss), damit alle Geometrien einer Klasse passen. */
export function prepareGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!geometry.getAttribute('color')) {
    const colors = new Float32Array(vertexCount(geometry) * 3).fill(1);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  return geometry;
}

/**
 * Vertex-Farbe eines Teils backen - ein Wert fuer alle Vertices.
 *
 * Die Werte duerfen ueber 1.0 liegen: das Composer-Ziel ist HalfFloat, Bloom
 * greift damit wie bei den alten Materialien (`emissive` + Intensity).
 */
export function tintGeometry(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const colors = new Float32Array(vertexCount(geometry) * 3);
  for (let index = 0; index < vertexCount(geometry); index += 1) {
    colors[index * 3] = color.r;
    colors[index * 3 + 1] = color.g;
    colors[index * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}
