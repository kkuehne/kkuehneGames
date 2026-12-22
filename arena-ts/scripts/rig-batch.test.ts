#!/usr/bin/env node
/**
 * Prueft `RigBatch` ohne Browser: Matrizen, Sichtbarkeit, Instanzfarbe und das
 * Nachwachsen der Puffer.
 *
 * `BatchedMesh` rechnet nur mit TypedArrays - kein WebGL, kein Canvas. Was
 * hier gruen ist, ist auf der GPU noch nicht bestaetigt; dafuer gibt es den
 * Spike (`client/spike/batched-mesh.html`, `pnpm spike:batch`).
 *
 * Aufruf: pnpm test:rigbatch
 */
import * as THREE from 'three';

import { RigBatch, type RigPartSet } from '../client/src/entities/RigBatch.ts';
import { CharacterRig } from '../client/src/entities/CharacterRig.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

interface TestRig {
  root: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  parts: RigPartSet;
}

/** Figur im Kleinformat: Rumpf mit zwei cloth-Teilen, Kopf mit glow-Teil. */
function buildRig(): TestRig {
  const root = new THREE.Group();
  const torso = new THREE.Group();
  torso.position.set(0, 1, 0);
  root.add(torso);
  const head = new THREE.Group();
  head.position.set(0, 0.5, 0);
  torso.add(head);

  const box = (): THREE.BoxGeometry => new THREE.BoxGeometry(0.4, 0.4, 0.4);
  const parts: RigPartSet = {
    cloth: [
      { geometry: box(), node: torso, local: new THREE.Matrix4().makeTranslation(0, 0, 0) },
      { geometry: box(), node: torso, local: new THREE.Matrix4().makeTranslation(0.2, 0, 0) },
    ],
    metal: [{ geometry: box(), node: torso, local: new THREE.Matrix4().makeTranslation(0, 0.2, 0) }],
    glow: [{ geometry: box(), node: head, local: new THREE.Matrix4().makeTranslation(0, 0, 0.2) }],
  };

  return { root, torso, head, parts };
}

function matrixOf(mesh: THREE.BatchedMesh, instanceId: number): THREE.Matrix4 {
  const target = new THREE.Matrix4();
  mesh.getMatrixAt(instanceId, target);
  return target;
}

const near = (a: number, b: number, tolerance = 1e-4): boolean => Math.abs(a - b) <= tolerance;
const positionOf = (matrix: THREE.Matrix4): THREE.Vector3 =>
  new THREE.Vector3().setFromMatrixPosition(matrix);

console.log('RigBatch');
console.log('');

// --- Anmelden ----------------------------------------------------------
const scene = new THREE.Group();
const batch = new RigBatch(scene);
const rig = buildRig();
const rigHandle = batch.addRig(rig.root, rig.parts);

check(
  'drei Batches, je Klasse einer',
  batch.stats.instances.cloth === 2 && batch.stats.instances.metal === 1 && batch.stats.instances.glow === 1,
  JSON.stringify(batch.stats.instances)
);
check('Batches haengen in der Szene', scene.children.includes(batch.root));
check(
  'kein Schattenwurf (statische Schattenkarte)',
  batch.batch('cloth').castShadow === false && batch.batch('glow').castShadow === false
);
check(
  'Objekt-Culling aus, Instanz-Culling an',
  batch.batch('cloth').frustumCulled === false && batch.batch('cloth').perObjectFrustumCulled === true
);

// --- Weltmatrizen ------------------------------------------------------
rig.root.position.set(10, 0, -4);
rig.torso.rotation.y = Math.PI / 2;
batch.writeMatrices();

const cloth = batch.batch('cloth');
const clothPosition = positionOf(matrixOf(cloth, 0));
check(
  'Matrix = Gelenk-Weltmatrix * lokale Lage',
  near(clothPosition.x, 10) && near(clothPosition.y, 1) && near(clothPosition.z, -4),
  `(${clothPosition.x.toFixed(2)}, ${clothPosition.y.toFixed(2)}, ${clothPosition.z.toFixed(2)})`
);

const glow = batch.batch('glow');
const glowPosition = positionOf(matrixOf(glow, 0));
check(
  'Kopf-Teil sitzt im Weltsystem am Kopf (Torso um 90 Grad gedreht)',
  near(glowPosition.x, 10.2) && near(glowPosition.y, 1.5) && near(glowPosition.z, -4),
  `(${glowPosition.x.toFixed(2)}, ${glowPosition.y.toFixed(2)}, ${glowPosition.z.toFixed(2)})`
);

// --- Gelenk-Sichtbarkeit ----------------------------------------------
rig.head.visible = false;
batch.writeMatrices();
check('unsichtbares Gelenk blendet nur seine Teile aus', glow.getVisibleAt(0) === false);
check('andere Gelenke bleiben sichtbar', cloth.getVisibleAt(0) === true);
rig.head.visible = true;

// --- Ganze Figur -------------------------------------------------------
batch.setVisible(rigHandle, false);
batch.writeMatrices();
check(
  'setVisible(false) blendet alle Teile der Figur aus',
  [batch.batch('cloth'), batch.batch('metal'), batch.batch('glow')].every(
    (mesh) => mesh.getVisibleAt(0) === false
  )
);
check('... auch die Bodenmarkierung', batch.batch('ring').getVisibleAt(0) === false);
batch.setVisible(rigHandle, true);
batch.writeMatrices();

// --- Instanzfarbe ------------------------------------------------------
batch.setColor(rigHandle, 'cloth', 0xff3300);
const color = new THREE.Color();
cloth.getColorAt(0, color);
check('setColor faerbt die Instanzen der Klasse', color.r > 0.9 && color.g < 0.3, color.getHexString());

// --- Treffer-Gluehen ---------------------------------------------------
batch.setGlow(rigHandle, 1);
glow.getColorAt(0, color);
check(
  'setGlow skaliert die Instanzfarbe der glow-Teile (grau, nicht farbig)',
  color.r > 2 && Math.abs(color.r - color.g) < 1e-4 && Math.abs(color.g - color.b) < 1e-4,
  `${color.r.toFixed(2)}/${color.g.toFixed(2)}/${color.b.toFixed(2)}`
);
batch.setGlow(rigHandle, 0);
glow.getColorAt(0, color);
check('setGlow(0) stellt den Ruhewert her', Math.abs(color.r - 1) < 1e-3, color.r.toFixed(3));

// --- Abmelden ----------------------------------------------------------
const second = buildRig();
const secondHandle = batch.addRig(second.root, second.parts);
check(
  'zweite Figur verdoppelt die Instanzen',
  batch.stats.instances.cloth === 4 && batch.stats.rigs === 2,
  JSON.stringify(batch.stats.instances)
);

batch.removeRig(secondHandle);
check(
  'removeRig gibt die Instanzen frei',
  batch.stats.instances.cloth === 2 && batch.stats.rigs === 1,
  JSON.stringify(batch.stats.instances)
);

// --- Nachwachsen -------------------------------------------------------
const tiny = new THREE.Group();
const growing = new RigBatch(tiny, {
  capacity: {
    cloth: { instances: 2, vertices: 1_000, indices: 2_000 },
    metal: { instances: 1, vertices: 1_000, indices: 2_000 },
    glow: { instances: 1, vertices: 1_000, indices: 2_000 },
  },
});

const first = buildRig();
const firstHandle = growing.addRig(first.root, first.parts);
growing.setColor(firstHandle, 'cloth', 0x00ff00);
growing.setVisible(firstHandle, false);
growing.writeMatrices();

const before = growing.batch('cloth').maxInstanceCount;
const third = buildRig();
third.root.position.set(0, 0, 6);
growing.addRig(third.root, third.parts);

const after = growing.batch('cloth').maxInstanceCount;
check('Puffer waechst bei Bedarf', after > before, `${before} -> ${after}`);
check('alle Figuren passen nach dem Neuaufbau', growing.stats.instances.cloth === 4, JSON.stringify(growing.stats.instances));

// Nach dem Neuaufbau muessen Farbe und Sichtbarkeit der ersten Figur erhalten sein.
const grown = growing.batch('cloth');
const kept = new THREE.Color();
grown.getColorAt(0, kept);
check('Instanzfarbe ueberlebt den Neuaufbau', kept.g > 0.9 && kept.r < 0.1, kept.getHexString());
check('Sichtbarkeit ueberlebt den Neuaufbau', grown.getVisibleAt(0) === false);

growing.setVisible(firstHandle, true);
growing.writeMatrices();
const thirdPosition = positionOf(matrixOf(grown, growing.stats.instances.cloth - 1));
check('Matrizen der neuen Figur stimmen', near(thirdPosition.z, 6), thirdPosition.z.toFixed(2));

// --- Aufraeumen --------------------------------------------------------
// --- Echte Figur: Ring gehoert zur Sichtbarkeit ------------------------
const ringScene = new THREE.Group();
const ringBatch = new RigBatch(ringScene);
const figure = new CharacterRig(
  { skinId: 'ranger', accentColor: 'cyan', backpackId: 'ammo_pack' } as never,
  0x38bdf8,
  ringBatch
);
ringBatch.writeMatrices();
const ringMesh = ringBatch.batch('ring');
const visibleRings = (): number => {
  let visible = 0;
  for (let id = 0; id < ringMesh.maxInstanceCount; id += 1) {
    if (ringMesh.getVisibleAt(id)) visible += 1;
  }
  return visible;
};
check('Figur bringt genau eine Bodenmarkierung mit', visibleRings() === 1, visibleRings());

// Jedes Teil muss eine gleichmaessige Skalierung haben. Eine verzerrte
// X-Achse waere genau das Zeichen fuer eine doppelt eingerechnete
// Eltern-Skalierung.
const scaleMatrix = new THREE.Matrix4();
const basis = new THREE.Vector3();
let stretched = 0;
for (const kind of ['cloth', 'trim', 'metal', 'glow', 'ring'] as const) {
  const mesh = ringBatch.batch(kind);
  for (let id = 0; id < mesh.maxInstanceCount; id += 1) {
    mesh.getMatrixAt(id, scaleMatrix);
    if (!scaleMatrix.elements.some((value) => value !== 0)) continue;
    basis.setFromMatrixColumn(scaleMatrix, 0);
    const sx = basis.length();
    basis.setFromMatrixColumn(scaleMatrix, 1);
    const sy = basis.length();
    if (Math.abs(sx - sy) > 0.01 * Math.max(sx, sy)) stretched += 1;
  }
}
check('keine Achse ist verzerrt (Eltern-Skalierung nur einmal)', stretched === 0, stretched);

figure.setVisible(false);
ringBatch.writeMatrices();
check('ausgeblendete Figur blendet auch den Ring aus', visibleRings() === 0, visibleRings());

figure.setVisible(true);
ringBatch.writeMatrices();
check('wieder sichtbar heisst wieder Ring', visibleRings() === 1, visibleRings());

figure.dispose();
ringBatch.dispose();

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
