import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * mergeSiblingMeshes - verschmilzt Meshes, die denselben Elternteil und
 * dasselbe Material teilen.
 *
 * Figuren und Waffen bestehen aus vielen kleinen Teilen (Kisten, Rohre,
 * Ringe). Jedes Teil ist ein eigener Draw-Call, obwohl mehrere davon
 * dasselbe Material benutzen - bei einer Figur mit Waffe kommen so schnell
 * 90 Stueck zusammen, und die GPU wechselt dafuer 90-mal den Zustand.
 *
 * Verschmolzen wird **nur zwischen Geschwistern**: die Gelenkkette
 * (`hips` → `torso` → `head`, Arme, Knie) bleibt unangetastet, weil dort
 * jedes Gelenk seine eigene Transformation braucht. Innerhalb eines Gelenks
 * bewegt sich nichts gegeneinander - also darf dort eine Geometrie entstehen.
 *
 * Teile, die der Aufrufer weiter animiert (Schlitten, Magazin, Leuchtkern),
 * werden ueber `keep` geschuetzt: sie bleiben eigene Meshes.
 *
 * Rueckgabe: Anzahl der eingesparten Meshes.
 */
export function mergeSiblingMeshes(
  root: THREE.Object3D,
  keep: Iterable<THREE.Object3D | null | undefined> = []
): number {
  const protectedObjects = new Set<THREE.Object3D>([root]);
  for (const item of keep) if (item) protectedObjects.add(item);

  const parents: THREE.Object3D[] = [];
  root.traverse((node) => parents.push(node));

  let removed = 0;

  for (const parent of parents) {
    const byMaterial = new Map<THREE.Material, THREE.Mesh[]>();

    for (const child of parent.children) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) continue;
      // Instanzen und Hautmeshes haben eigene Puffer - nicht verschmelzen.
      if ((mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) continue;
      if ((mesh as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh) continue;
      if (protectedObjects.has(mesh)) continue;
      // Ein Mesh mit Kindern ist ein Gelenk oder Traeger, kein Blatt.
      if (mesh.children.length > 0) continue;
      if (!mesh.visible) continue;
      if (mesh.renderOrder !== 0) continue;
      if (Array.isArray(mesh.material)) continue;

      const list = byMaterial.get(mesh.material) ?? [];
      list.push(mesh);
      byMaterial.set(mesh.material, list);
    }

    for (const [material, meshes] of byMaterial) {
      if (meshes.length < 2) continue;
      // Nur verschmelzen, was auch gleich gezeichnet wird.
      const first = meshes[0]!;
      const sameShadows = meshes.every(
        (mesh) => mesh.castShadow === first.castShadow && mesh.receiveShadow === first.receiveShadow
      );
      if (!sameShadows) continue;

      const parts: THREE.BufferGeometry[] = [];
      for (const mesh of meshes) {
        mesh.updateMatrix();
        const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
        geometry.applyMatrix4(mesh.matrix);
        parts.push(geometry);
      }

      const merged = mergeGeometries(parts, false);
      for (const part of parts) part.dispose();
      if (!merged) continue;

      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = first.name;
      mesh.castShadow = first.castShadow;
      mesh.receiveShadow = first.receiveShadow;
      mesh.frustumCulled = true;

      for (const old of meshes) {
        parent.remove(old);
        old.geometry.dispose();
        removed += 1;
      }
      parent.add(mesh);
      removed -= 1;
    }
  }

  return removed;
}
