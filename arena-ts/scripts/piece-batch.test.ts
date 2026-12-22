#!/usr/bin/env node
/**
 * Prueft `PieceBatch` ohne Browser: Pools je Art/Stufe, Einrast-Animation,
 * Platzfreigabe und Pufferwachstum.
 *
 * Aufruf: pnpm test:piecebatch
 */
import * as THREE from 'three';

const { PieceBatch } = await import('../client/src/building/PieceBatch.ts');
const { BUILD_FOUNDATION, BUILD_PIECE_SNAP_MS, getPieceConfig, gridBase, gridCenter } = await import(
  '../shared/building/BuildingConfig.ts'
);

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

/** Anzahl gezeichneter Instanzen einer Ebene (Name `build-<art>-<stufe>`). */
function countOf(root: THREE.Object3D, name: string): number {
  let count = 0;
  root.traverse((node) => {
    const mesh = node as THREE.InstancedMesh;
    if (mesh.isInstancedMesh && mesh.name === name) count = mesh.count;
  });
  return count;
}

function scaleOf(mesh: THREE.InstancedMesh, index: number): number {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  return new THREE.Vector3().setFromMatrixScale(matrix).x;
}

console.log('PieceBatch');
console.log('');

const scene = new THREE.Group();
const batch = new PieceBatch(scene);
const now = 1_000;

// --- Anlegen -----------------------------------------------------------
check('ein Bauteil legt genau einen Pott an', batch.upsert('a', 'wall', 0, 0, 0, 0, 0, 'healthy', now));
check('Groesse zaehlt die Teile', batch.size === 1, batch.size);
check('Wand liegt im gesunden Pott', countOf(batch.root, 'build-wall-healthy') === 1);
check('kein Pott fuer unbenutzte Arten', countOf(batch.root, 'build-ramp-healthy') === 0);

// --- Einrast-Animation und Matrix --------------------------------------
const pool = batch.root.children.find(
  (child) => (child as THREE.InstancedMesh).name === 'build-wall-healthy'
) as THREE.InstancedMesh;
check('Instanzen werden nicht gefrustumt', pool.frustumCulled === false);
check('frisch platziert startet kleiner', scaleOf(pool, 0) < 0.9, scaleOf(pool, 0).toFixed(2));
batch.update(now + BUILD_PIECE_SNAP_MS + 1);
check('nach 80 ms ist es voll gross', Math.abs(scaleOf(pool, 0) - 1) < 1e-3, scaleOf(pool, 0).toFixed(3));

const matrix = new THREE.Matrix4();
pool.getMatrixAt(0, matrix);
const position = new THREE.Vector3().setFromMatrixPosition(matrix);
check(
  'Bauteil sitzt auf seiner Rasterzelle (Wand auf der Zellkante)',
  // Eine Wand steht auf der Kante ihrer Zelle: 2,00 m von der Zellmitte.
  Math.abs(position.x - gridCenter(0)) < 1e-4 &&
    Math.abs(position.z - (gridCenter(0) - 2)) < 1e-4 &&
    // Die Instanz ist das Mesh, nicht die Gruppe: Fundament liegt unter,
    // die Oberkante sitzt auf der Wandhoehe.
    Math.abs(
      position.y -
        (gridBase(0) + (getPieceConfig('wall').height - BUILD_FOUNDATION.wall) / 2)
    ) < 1e-4,
  `(${position.x.toFixed(2)}, ${position.y.toFixed(2)}, ${position.z.toFixed(2)})`
);

// --- Schadensstufe -----------------------------------------------------
batch.upsert('a', 'wall', 0, 0, 0, 0, 0, 'critical', now + 200);
check(
  'beschaedigt wechselt den Pott',
  countOf(batch.root, 'build-wall-healthy') === 0 && countOf(batch.root, 'build-wall-critical') === 1
);

// --- Entfernen ---------------------------------------------------------
check('remove meldet Erfolg', batch.remove('a'));
check('danach ist kein Bauteil mehr da', batch.size === 0 && countOf(batch.root, 'build-wall-critical') === 0);
check('unbekanntes Bauteil meldet false', batch.remove('gibt-es-nicht') === false);

// --- Dichte Plaetze bei Swap-Remove ------------------------------------
for (let index = 0; index < 3; index += 1) {
  batch.upsert(`b${index}`, 'floor', index, 0, 0, 0, 0, 'healthy', now);
}
const floors = batch.root.children.find(
  (child) => (child as THREE.InstancedMesh).name === 'build-floor-healthy'
) as THREE.InstancedMesh;
// Einrast-Animation abschliessen: erst bei Scale 1 sitzt die Platte exakt.
batch.update(now + BUILD_PIECE_SNAP_MS + 1);
check('Boden wird nicht gefrustumt', floors.frustumCulled === false);
check(
  'dünne Platte ist beidseitig sichtbar',
  (floors.material as THREE.MeshStandardMaterial).side === THREE.DoubleSide
);
const floorMatrix = new THREE.Matrix4();
floors.getMatrixAt(0, floorMatrix);
const floorPosition = new THREE.Vector3().setFromMatrixPosition(floorMatrix);
const floorTop =
  floorPosition.y + (getPieceConfig('floor').height + BUILD_FOUNDATION.floor) / 2;
check(
  'Bodenoberkante bleibt auf der Kollision',
  Math.abs(floorTop - getPieceConfig('floor').height) < 1e-4,
  floorTop.toFixed(3)
);
batch.remove('b0');
check('Luecke in der Mitte wird geschlossen', floors.count === 2, floors.count);
const shifted = new THREE.Matrix4();
floors.getMatrixAt(0, shifted);
check(
  'das letzte Teil rutscht nach vorn',
  Math.abs(new THREE.Vector3().setFromMatrixPosition(shifted).x - gridCenter(2)) < 1e-4
);

// --- Pufferwachstum ----------------------------------------------------
for (let index = 0; index < 40; index += 1) {
  batch.upsert(`w${index}`, 'wall', index % 10, 0, Math.floor(index / 10), 0, 0, 'healthy', now);
}
const grown = batch.root.children.find(
  (child) => (child as THREE.InstancedMesh).name === 'build-wall-healthy'
) as THREE.InstancedMesh;
check(
  'Puffer waechst ueber die Startgroesse hinaus',
  grown.instanceMatrix.count > 32 && grown.count === 40,
  `${grown.count} Teile bei ${grown.instanceMatrix.count} Plaetzen`
);

// --- Aufraeumen --------------------------------------------------------
batch.dispose();
check('dispose raeumt die Szene', scene.children.length === 0, scene.children.length);

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('Alle Pruefungen bestanden.');
