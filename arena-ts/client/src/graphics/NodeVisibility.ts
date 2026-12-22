import type * as THREE from 'three';

/**
 * Sichtbarkeit eines Knotens inklusive aller Vorfahren bis `root`.
 *
 * Gebatchte Teile haengen nicht mehr im Baum, ihre Sichtbarkeit muss also aus
 * den Gelenken/Knoten kommen, an denen sie haengen (Gleitschirmsegel,
 * Gurtglieder, Muendungsfeuer). Der Cache gilt fuer **einen** Durchlauf
 * (Frame) - `writeMatrices` leert ihn vorher.
 */
export function isNodeVisible(
  node: THREE.Object3D,
  root: THREE.Object3D,
  cache: Map<THREE.Object3D, boolean>
): boolean {
  const chain: THREE.Object3D[] = [];
  let current: THREE.Object3D | null = node;
  let visible = true;

  while (current) {
    const cached = cache.get(current);
    if (cached !== undefined) {
      visible = cached;
      break;
    }
    chain.push(current);
    if (current === root) break;
    current = current.parent;
  }

  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const object = chain[index]!;
    visible = visible && object.visible;
    cache.set(object, visible);
  }
  return visible;
}
