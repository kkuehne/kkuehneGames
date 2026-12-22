#!/usr/bin/env node
/**
 * Zeilenloses Werkzeug: zaehlt die Meshes von Figuren und Waffen.
 *
 * Die Draw-Calls des Clients haengen fast nur an der Zahl der Meshes (jedes
 * Mesh ist ein Draw-Call, solange es im Bild ist). Dieses Skript baut die
 * Modelle ohne Browser (Canvas wird gestubbt) und prueft:
 *
 * - eine Figur zeichnet nur noch ihre Bodenmarkierung selbst; ihre Teile
 *   liegen in fuenf Batches (cloth | trim | metal | glow | ring)
 * - keine Waffe reisst die Obergrenze (das LMG hat einen beweglichen Gurt,
 *   dessen Glieder einzeln ausgeblendet werden - deshalb die Ausnahme)
 *
 * Aufruf: pnpm test:meshcount
 */
import * as THREE from 'three';

import { installDomStub } from './dom-stub.ts';

installDomStub();

const { createWeaponModel, WeaponMaterials } = await import(
  '../client/src/weapons/WeaponMeshFactory.ts'
);
const { CharacterRig } = await import('../client/src/entities/CharacterRig.ts');
const { RigBatch } = await import('../client/src/entities/RigBatch.ts');
const { ChestGeometries } = await import('../client/src/loot/ChestGeometries.ts');

/** Obergrenzen je Waffe - Stand nach dem Verschmelzen der statischen Teile. */
const LIMITS: Record<string, number> = {
  pickaxe: 8,
  pistol: 32,
  shotgun: 24,
  blaster: 16,
  sniper: 32,
  // Gurtglieder werden einzeln ausgeblendet und bleiben eigene Meshes
  lmg: 90,
  minigun: 16,
  rocket: 20,
  // Schlauch, Flasche und Pilotflamme bleiben beweglich
  flamethrower: 36,
};

function countMeshes(root: THREE.Object3D): number {
  let meshes = 0;
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) meshes += 1;
  });
  return meshes;
}

let failures = 0;
const materials = new WeaponMaterials(0x38bdf8);
/** Meshes je Materialname - zeigt, was ein Waffen-Batch zusammenfassen kann. */
const byMaterial = new Map<string, number>();

for (const [weaponId, limit] of Object.entries(LIMITS)) {
  const model = createWeaponModel(weaponId as never, materials);
  const meshes = countMeshes(model.root);
  const ok = meshes <= limit;
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} Waffe ${weaponId.padEnd(8)} ${String(meshes).padStart(3)} Meshes (Grenze ${limit})`);

  model.root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const name = mesh.material.name || mesh.material.type;
    byMaterial.set(name, (byMaterial.get(name) ?? 0) + 1);
  });
}

console.log('');
console.log('Meshes je Material (alle acht Waffen zusammen):');
for (const [name, count] of [...byMaterial.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${name.padEnd(22)} ${String(count).padStart(3)}`);
}
console.log('');

const rigScene = new THREE.Group();
const rigBatch = new RigBatch(rigScene);
const rig = new CharacterRig(
  { skinId: 'ranger', accentColor: 'cyan', backpackId: 'ammo_pack' } as never,
  0x38bdf8,
  rigBatch
);
const rigMeshes = countMeshes(rig.group);
const rigParts =
  rigBatch.stats.instances.cloth +
  rigBatch.stats.instances.trim +
  rigBatch.stats.instances.metal +
  rigBatch.stats.instances.glow;
const rigBatches = countMeshes(rigBatch.root);
// Auch die Bodenmarkierung ist gebatcht: die Figur hat kein eigenes Mesh mehr.
const rigLimit = 0;
if (rigMeshes > rigLimit || rigParts < 30 || rigBatches > 5) failures += 1;
console.log(
  `${rigMeshes <= rigLimit && rigParts >= 30 && rigBatches <= 5 ? 'ok  ' : 'FAIL'} Figur           ` +
    `${String(rigMeshes).padStart(3)} Mesh(s) + ${rigParts} Teile in ${rigBatches} Batches`
);

if (failures > 0) {
  console.error(`\n${failures} Modell(e) ueber der Grenze - Teile wieder verschmelzen statt neu bauen.`);
  process.exit(1);
}

// Truhen: die verschmolzenen Geometrien muessen die Maße der alten
// Einzelteile tragen (Korpus 1,10 x 0,60 x 0,80 m, Deckel 1,10 x 0,16 m).
const chest = new ChestGeometries();
const bodyBox = new THREE.Box3().setFromBufferAttribute(
  chest.woodBody.getAttribute('position') as THREE.BufferAttribute
);
const bodySize = bodyBox.getSize(new THREE.Vector3());
const chestOk =
  Math.abs(bodySize.x - 1.1) < 0.01 &&
  Math.abs(bodySize.y - 0.6) < 0.01 &&
  Math.abs(bodySize.z - 0.8) < 0.01 &&
  chest.woodBody.getAttribute('color') !== undefined;
if (!chestOk) failures += 1;
console.log(
  `${chestOk ? 'ok  ' : 'FAIL'} Truhe           ${bodySize.x.toFixed(2)} x ${bodySize.y.toFixed(2)} x ${bodySize.z.toFixed(2)} m, Vertex-Farben ${chest.woodBody.getAttribute('color') ? 'ja' : 'nein'}`
);

if (failures > 0) {
  console.error(`\n${failures} Pruefung(en) fehlgeschlagen.`);
  process.exit(1);
}

console.log('\nOK - alle Modelle innerhalb der Grenzen, Truhen mit richtigen Maßen.');
