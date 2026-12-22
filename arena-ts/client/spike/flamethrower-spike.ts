/**
 * Sichtpruefung des Flammenwerfer-Modells.
 *
 * Wegwerf-Seite: baut das echte Modell aus `WeaponMeshFactory` mit den echten
 * PBR-Materialien und beleuchtet es wie im Spiel (Env-Map, warmes/Kaltlicht,
 * Bloom). Nur zum Anschauen und fuer den Screenshot.
 *
 * Aufruf: `pnpm dev:client`, dann
 *   node scripts/spike-batched-mesh.mjs "http://localhost:5199/spike/flamethrower.html"
 */
import * as THREE from 'three';

import { DEFAULT_PIPELINE, RenderPipeline } from '../src/graphics/RenderPipeline.ts';
import { createWeaponModel, WeaponMaterials } from '../src/weapons/WeaponMeshFactory.ts';
import { weaponEnvironment } from '../src/weapons/mesh/WeaponMaterials.ts';

const pipeline = new RenderPipeline(document.body, {
  ...DEFAULT_PIPELINE,
  bloomStrength: 0.42,
  bloomThreshold: 0.9,
});

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b12);
scene.fog = new THREE.Fog(0x070b12, 4, 9);

const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.05, 40);
camera.position.set(0.9, 0.5, 1.15);
camera.lookAt(0, 0.02, -0.3);

// --- Licht: Schluessel, kaltes Gegenlicht, warmes Feuer -----------------
scene.add(new THREE.HemisphereLight(0xbcd9f7, 0x1a1410, 0.55));

const key = new THREE.DirectionalLight(0xfff3dd, 2.1);
key.position.set(2.2, 3.0, -1.4);
key.castShadow = true;
scene.add(key);

const rim = new THREE.DirectionalLight(0x7cc4ff, 1.15);
rim.position.set(-2.4, 1.4, 1.6);
scene.add(rim);

const fire = new THREE.PointLight(0xff8a3a, 3.4, 4, 2);
fire.position.set(0.05, 0.08, -1.15);
scene.add(fire);

// --- Boden: dunkler, leicht spiegelnder Sockel --------------------------
const floorMaterial = new THREE.MeshStandardMaterial({
  color: 0x1b2230,
  metalness: 0.45,
  roughness: 0.42,
  envMap: weaponEnvironment(),
  envMapIntensity: 0.8,
});
const floor = new THREE.Mesh(new THREE.CircleGeometry(2.4, 64), floorMaterial);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.42;
floor.receiveShadow = true;
scene.add(floor);

const ring = new THREE.Mesh(
  new THREE.TorusGeometry(0.92, 0.012, 8, 96),
  new THREE.MeshBasicMaterial({ color: 0x2f6f9f, transparent: true, opacity: 0.55 })
);
ring.rotation.x = -Math.PI / 2;
ring.position.y = -0.415;
scene.add(ring);

// --- Die Waffe ----------------------------------------------------------
const materials = new WeaponMaterials(0x38bdf8);
const model = createWeaponModel('flamethrower', materials);
model.root.position.set(0, 0, 0);
model.root.rotation.set(0.05, -0.55, 0);
model.root.traverse((child) => {
  if (child instanceof THREE.Mesh) {
    child.castShadow = true;
    child.receiveShadow = true;
  }
});
scene.add(model.root);

// Pilotflamme etwas groesser und heller fuer das Bild
if (model.pilotFlame) model.pilotFlame.scale.set(1.15, 1.15, 1.3);

const label = document.createElement('div');
label.textContent = 'FLAMMENWERFER · 100 TANK · 8,5 m KEGEL';
label.style.cssText =
  'position:absolute;left:26px;bottom:22px;color:#8fb4e6;font:12px/1.4 ui-monospace,Consolas,monospace;letter-spacing:1.5px';
document.body.appendChild(label);

function resize(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  pipeline.resize(width, height);
}
window.addEventListener('resize', resize);
resize();

let elapsed = 0;
let last = performance.now();

function frame(now: number): void {
  const delta = Math.min(0.05, (now - last) / 1000);
  last = now;
  elapsed += delta;

  // Langsame Drehung, damit die Rundungen und der Schlauch lesbar sind
  model.root.rotation.y = -0.2 + Math.sin(elapsed * 0.3) * 0.12;
  if (model.pilotFlame) {
    model.pilotFlame.scale.z = 1.2 + Math.sin(elapsed * 24) * 0.18 + Math.sin(elapsed * 37) * 0.08;
  }
  fire.intensity = 3.2 + Math.sin(elapsed * 19) * 1.1;

  pipeline.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const anyWindow = window as typeof window & {
  __spike?: { lines: string[] };
  __spikeReady?: boolean;
};
anyWindow.__spike = {
  lines: [
    'Flamethrower-Modell gerendert',
    'Materialien: Gunmetal, Industrie-Lack, Messing, gerippter Gummi, blaues Visier',
  ],
};
anyWindow.__spikeReady = true;
