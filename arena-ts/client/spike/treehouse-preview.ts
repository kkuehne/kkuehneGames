/**
 * Sichtpruefung des Baumhaus-Dorfs.
 *
 * Wegwerf-Seite: baut die echte Welt aus dem Seed, stellt genau die Modelle
 * hin, die im Spiel stehen (`TreehouseBuilder`, `TreehouseBridgeBuilder`) und
 * schaut von aussen auf das Dorf - Stamm, Kabine, Bullauge, Veranda, Krone,
 * Haengebruecken und Aufstiegs-Rampe in einem Bild.
 *
 * Aufruf: `pnpm dev:client` und dann
 *   node scripts/spike-batched-mesh.mjs "http://localhost:5173/spike/treehouse.html"
 */
import * as THREE from 'three';

import { generateOpenWorld } from '@arena/shared/world/WorldGenerator';

import { TreehouseBridgeBuilder } from '../src/world/TreehouseBridgeBuilder.ts';
import { TreehouseBuilder } from '../src/world/TreehouseBuilder.ts';
import { TreehouseMaterials } from '../src/world/TreehouseMaterials.ts';

const SEED = Number(new URLSearchParams(window.location.search).get('seed') ?? 20261220);

const world = generateOpenWorld(SEED);
const village = world.treehouses;
const baseY = Math.min(...village.treehouses.map((site) => site.groundY));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9dc7e6);
scene.fog = new THREE.Fog(0x9dc7e6, 120, 320);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.2, 900);

scene.add(new THREE.HemisphereLight(0xbfd9f2, 0x2c4a2c, 1.15));
const sun = new THREE.DirectionalLight(0xfff2d0, 2.3);
sun.position.set(village.x + 46, village.y + 70, village.z + 30);
sun.target.position.set(village.x, village.y, village.z);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 220;
sun.shadow.camera.left = -70;
sun.shadow.camera.right = 70;
sun.shadow.camera.top = 70;
sun.shadow.camera.bottom = -70;
sun.shadow.bias = -0.0006;
scene.add(sun, sun.target);

// Boden: eine gruene Flaeche auf Hoehe des tiefsten Stammfusses
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(160, 48),
  new THREE.MeshStandardMaterial({ color: 0x3f7a44, roughness: 0.97, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = baseY - 0.05;
ground.receiveShadow = true;
scene.add(ground);

const materials = new TreehouseMaterials();
const builder = new TreehouseBuilder(scene, materials);
builder.build(village);

const bridges = new TreehouseBridgeBuilder(scene, materials);
bridges.build(village);

// Blick von aussen auf das Dorf, leicht erhoeht: Veranden, Bruecken und die
// Kabinen mit Bullauge liegen gleichzeitig im Bild. `?view=bridge` und
// `?view=cabin` zoomen auf einen Ausschnitt.
const view = new URLSearchParams(window.location.search).get('view') ?? 'village';
const target = new THREE.Vector3(village.x, village.y + 17, village.z);

if (view === 'bridge') {
  const bridge = village.bridges[0]!;
  const mid = new THREE.Vector3(
    (bridge.from.x + bridge.to.x) / 2,
    (bridge.from.y + bridge.to.y) / 2 + 1,
    (bridge.from.z + bridge.to.z) / 2
  );
  target.copy(mid);
  camera.position.set(mid.x + 9, mid.y + 7, mid.z + 11);
  camera.lookAt(mid);
} else if (view === 'cabin') {
  const site = village.treehouses[2] ?? village.treehouses[0]!;
  const cabinTarget = new THREE.Vector3(site.x, site.deckY + 1.4, site.z);
  target.copy(cabinTarget);
  camera.position.set(site.x + 13, site.deckY + 4.5, site.z + 14);
  camera.lookAt(cabinTarget);
} else if (view === 'porthole') {
  const site = village.treehouses[0]!;
  const cabinTarget = new THREE.Vector3(site.x, site.deckY + 1.5, site.z);
  target.copy(cabinTarget);
  // Genau vor der Rueckwand (Bullauge), 13 m davor
  const back = ((site.rotY + 180) * Math.PI) / 180;
  camera.position.set(
    site.x + Math.sin(back) * 13,
    site.deckY + 3.2,
    site.z + Math.cos(back) * 13
  );
  camera.lookAt(cabinTarget);
} else {
  camera.position.set(village.x + 40, village.y + 30, village.z + 44);
  camera.lookAt(target);
}

const report = document.getElementById('report');
const first = village.treehouses[0]!;

function frame(): void {
  renderer.render(scene, camera);
}

frame();
renderer.render(scene, camera);

if (report) {
  report.textContent =
    `Seed ${SEED} · ${village.treehouses.length} Baumhaeuser · ` +
    `${village.bridges.length} Bruecken · ${village.planks.length} Planken\n` +
    `Veranda ${first.height.toFixed(1)} m ueber Boden · Dorf bei ${village.x}/${village.z}`;
}

let meshes = 0;
scene.traverse((node) => {
  if ((node as THREE.Mesh).isMesh) meshes += 1;
});

// Nur-Lese-Haken fuer den Screenshot-Runner (`lines` = Zeilen zum Ablesen)
(window as unknown as { __spike: unknown }).__spike = {
  ok: village.treehouses.length >= 3 && village.planks.length > 0,
  lines: [
    `Seed ${SEED}`,
    `Baumhaeuser: ${village.treehouses.length} (Veranda ${village.treehouses
      .map((site) => site.height.toFixed(1))
      .join(' / ')} m)`,
    `Bruecken: ${village.bridges.length} mit ${village.planks.length} Planken`,
    `Meshes im Bild: ${meshes}`,
    `Dorf bei ${village.x}/${village.z}, Boden ${baseY.toFixed(1)} m`,
  ],
  seed: SEED,
  houses: village.treehouses.length,
  bridges: village.bridges.length,
  planks: village.planks.length,
  meshes,
};
(window as unknown as { __spikeReady: boolean }).__spikeReady = true;

// Ein zweites Bild nach dem Aufbau (Texturen/Schatten sind dann sicher da)
setTimeout(frame, 250);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  frame();
});
