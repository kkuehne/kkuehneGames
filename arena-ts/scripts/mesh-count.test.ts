#!/usr/bin/env node
/**
 * Zeilenloses Werkzeug: zaehlt die Meshes von Figuren und Waffen.
 *
 * Die Draw-Calls des Clients haengen fast nur an der Zahl der Meshes (jedes
 * Mesh ist ein Draw-Call, solange es im Bild ist). Dieses Skript baut die
 * Modelle ohne Browser (Canvas wird gestubbt) und prueft:
 *
 * - eine Figur zeichnet nur noch ihre Bodenmarkierung selbst; ihre Teile
 *   liegen in vier Batches (cloth | trim | metal | glow)
 * - keine Waffe reisst die Obergrenze (das LMG hat einen beweglichen Gurt,
 *   dessen Glieder einzeln ausgeblendet werden - deshalb die Ausnahme)
 *
 * Aufruf: pnpm test:meshcount
 */
import * as THREE from 'three';

const noop = () => undefined;
const contextStub = new Proxy(
  {
    canvas: { width: 256, height: 256 },
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    measureText: () => ({ width: 10 }),
    putImageData: noop,
  },
  { get: (target, key) => (key in target ? (target as Record<string | symbol, unknown>)[key] : noop) }
);

const canvasStub = (): unknown => ({
  width: 0,
  height: 0,
  getContext: () => contextStub,
  style: {},
  addEventListener: noop,
  removeEventListener: noop,
});

(globalThis as unknown as { document: unknown }).document = {
  createElement: canvasStub,
  createElementNS: canvasStub,
  body: { appendChild: noop, removeChild: noop },
};
(globalThis as unknown as { window: unknown }).window = {
  devicePixelRatio: 1,
  innerWidth: 1600,
  innerHeight: 900,
  addEventListener: noop,
  removeEventListener: noop,
};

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

for (const [weaponId, limit] of Object.entries(LIMITS)) {
  const model = createWeaponModel(weaponId as never, materials);
  const meshes = countMeshes(model.root);
  const ok = meshes <= limit;
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} Waffe ${weaponId.padEnd(8)} ${String(meshes).padStart(3)} Meshes (Grenze ${limit})`);
}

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
// Nur die Bodenmarkierung bleibt ein eigenes Mesh - die Teile sind gebatcht.
const rigLimit = 1;
if (rigMeshes > rigLimit || rigParts < 30 || rigBatches > 4) failures += 1;
console.log(
  `${rigMeshes <= rigLimit && rigParts >= 30 && rigBatches <= 4 ? 'ok  ' : 'FAIL'} Figur           ` +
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
