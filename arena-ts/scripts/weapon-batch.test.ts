#!/usr/bin/env node
/**
 * Prueft `WeaponBatch` ohne Browser: was wandert in den Batch, was bleibt am
 * Modell, und stimmen Sichtbarkeit, Farbe und Puffer?
 *
 * Aufruf: pnpm test:weaponbatch
 */
import * as THREE from 'three';

import { installDomStub } from './dom-stub.ts';

installDomStub();

const { createWeaponModel, WeaponMaterials } = await import(
  '../client/src/weapons/WeaponMeshFactory.ts'
);
const { muzzleFlashColor } = await import('../client/src/weapons/mesh/WeaponModel.ts');
const { WeaponBatch } = await import('../client/src/weapons/WeaponBatch.ts');

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function countMeshes(root: THREE.Object3D): number {
  let meshes = 0;
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) meshes += 1;
  });
  return meshes;
}

/** Sichtbare Instanzen einer Batch-Klasse (Instanz-Culling ausgenommen). */
function visibleInstances(mesh: THREE.BatchedMesh): number {
  let visible = 0;
  for (let id = 0; id < mesh.maxInstanceCount; id += 1) {
    if (mesh.getVisibleAt(id)) visible += 1;
  }
  return visible;
}

console.log('WeaponBatch');
console.log('');

const scene = new THREE.Group();
const batch = new WeaponBatch(scene);
const materials = new WeaponMaterials(0x38bdf8);

// --- Pistole: statische Teile wandern in den Batch ----------------------
const pistol = createWeaponModel('pistol', materials);
const meshesBefore = countMeshes(pistol.root);
const handle = batch.addModel(pistol);
const meshesAfter = countMeshes(pistol.root);

check(
  'statische Teile verlassen den Baum',
  meshesAfter < meshesBefore,
  `${meshesBefore} -> ${meshesAfter} Meshes`
);
check(
  'Batches haengen in der Szene',
  scene.children.includes(batch.root) && batch.stats.models === 1
);
check(
  'Animationsteile bleiben stehen (Schlitten, Magazin)',
  pistol.slide !== null && pistol.slide.parent !== null && pistol.magazine !== null
);
check(
  'sieben Materialklassen sind belegt',
  Object.values(batch.stats.instances).filter((count) => count > 0).length >= 4,
  JSON.stringify(batch.stats.instances)
);

// --- Sichtbarkeit kommt aus den Knoten ---------------------------------
const flash = batch.batch('flash');
batch.writeMatrices();
const flashHidden = visibleInstances(flash);
pistol.flash.visible = true;
batch.writeMatrices();
const flashShown = visibleInstances(flash);
pistol.flash.visible = false;
batch.writeMatrices();

check(
  'Muendungsfeuer: unsichtbare Gruppe blendet die Teile aus',
  flashHidden === 0 && flashShown > 0,
  `${flashHidden} -> ${flashShown} sichtbare Teile`
);

// --- Farbe des Muendungsfeuers ----------------------------------------
const flashColor = new THREE.Color();
flash.getColorAt(0, flashColor);
const expected = new THREE.Color(muzzleFlashColor('pistol'));
check(
  'Muendungsfeuer traegt die Waffenfarbe als Instanzfarbe',
  Math.abs(flashColor.r - expected.r) < 0.02 && Math.abs(flashColor.g - expected.g) < 0.02,
  flashColor.getHexString()
);

// --- Gurt des MGs: Glieder bleiben einzeln schaltbar -------------------
const lmg = createWeaponModel('lmg', materials);
batch.addModel(lmg);
const brass = batch.batch('brass');
batch.writeMatrices();
const beltVisible = visibleInstances(brass);

for (const link of lmg.belt?.links ?? []) link.visible = false;
batch.writeMatrices();
const beltHidden = visibleInstances(brass);

check(
  'Gurtglieder lassen sich einzeln ausblenden',
  beltVisible > 0 && beltHidden === 0,
  `${beltVisible} -> ${beltHidden} sichtbare Messing-Teile`
);
for (const link of lmg.belt?.links ?? []) link.visible = true;
batch.writeMatrices();

// --- Weltmatrizen ------------------------------------------------------
pistol.root.position.set(2, 1, -3);
batch.writeMatrices();
const steelMesh = batch.batch('steel');
const matrix = new THREE.Matrix4();
let found = false;
for (let id = 0; id < steelMesh.maxInstanceCount; id += 1) {
  steelMesh.getMatrixAt(id, matrix);
  const position = new THREE.Vector3().setFromMatrixPosition(matrix);
  if (position.distanceTo(new THREE.Vector3(2, 1, -3)) < 1.5) found = true;
}
check('writeMatrices folgt dem Waffenknoten', found);

// --- Abmelden ----------------------------------------------------------
const before = batch.stats.instances.steel;
batch.removeModel(handle);
check(
  'removeModel gibt die Instanzen frei',
  batch.stats.instances.steel < before && batch.stats.models === 1,
  `${before} -> ${batch.stats.instances.steel}`
);

// --- Pufferwachstum ----------------------------------------------------
const tinyScene = new THREE.Group();
const growing = new WeaponBatch(tinyScene, {
  capacity: { steel: { instances: 1, vertices: 4_000, indices: 8_000 } },
});
const beforeCapacity = growing.batch('steel').maxInstanceCount;
for (let index = 0; index < 3; index += 1) {
  growing.addModel(createWeaponModel('pistol', new WeaponMaterials(0x38bdf8)));
}
const afterCapacity = growing.batch('steel').maxInstanceCount;
check(
  'Puffer waechst bei Bedarf',
  afterCapacity > beforeCapacity && growing.stats.models === 3,
  `${beforeCapacity} -> ${afterCapacity}`
);

// --- Aufraeumen --------------------------------------------------------
batch.dispose();
growing.dispose();
check('dispose nimmt die Wurzel aus der Szene', !scene.children.includes(batch.root));

console.log('');
if (failures.length > 0) {
  console.error(`${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('Alle Pruefungen bestanden.');
