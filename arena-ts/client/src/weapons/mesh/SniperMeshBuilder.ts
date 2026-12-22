import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { WeaponMaterials } from './WeaponMaterials.ts';
import { TextureFactory } from '../../graphics/TextureFactory.ts';
import {
  box,
  boxPart,
  curvedStock,
  cylinder,
  hollowMuzzle,
  mergedBoxes,
  rail,
  roundedBox,
  screwHead,
  sphere,
  torus,
  triggerGuard,
  ventSlots,
} from './MeshParts.ts';
import {
  buildFlash,
  buildLmgFlash,
  muzzleFlashColor,
  muzzleLightPeak,
  type WeaponModel,
} from './WeaponModel.ts';

/**
 * SniperMeshBuilder - das Praezisionsgewehr.
 *
 * Aus WeaponMeshFactory ausgelagert (reines Refactoring, gleiche Geometrie).
 */

export function buildSniper(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.78);
  root.position.z = -0.22;

  const body = box(0.13, 0.15, 0.58, materials.gunmetal);
  body.position.set(0, 0, 0.08);
  root.add(body);
  rail(root, materials.steel, 0.085, -0.14, 9, 0.05, 0.026);

  // Gehaeuse-Schrauben seitlich
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.066, 0.02, 0.24);
    screwHead(root, materials, side * 0.066, 0.02, 0.0);
  }

  const barrel = cylinder(0.031, 0.034, 1.5, materials.steel, 14);
  barrel.position.set(0, 0.02, -1.02);
  root.add(barrel);

  // Muendungsbremse mit Schlitzen
  const brake = cylinder(0.052, 0.052, 0.18, materials.gunmetal, 14);
  brake.position.set(0, 0.02, -1.78);
  root.add(brake);

  for (let index = 0; index < 3; index += 1) {
    const slot = box(0.115, 0.016, 0.03, materials.gunmetal);
    slot.position.set(0, 0.02, -1.73 - index * 0.045);
    root.add(slot);
  }

  hollowMuzzle(root, materials, -1.885, 0.055, 0.02);

  // Zielfernrohr: Rohr, Ringe, Montagen, Linse
  const scopeTube = cylinder(0.052, 0.052, 0.42, materials.gunmetal, 16);
  scopeTube.position.set(0, 0.19, -0.04);
  root.add(scopeTube);

  for (const z of [-0.16, 0.08]) {
    const ring = torus(0.056, 0.009, materials.steel, 16);
    ring.position.set(0, 0.19, z);
    root.add(ring);

    const mount = box(0.032, 0.062, 0.05, materials.steel);
    mount.position.set(0, 0.142, z);
    root.add(mount);
  }

  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.046, 18), materials.lens);
  lens.position.set(0, 0.19, -0.256);
  lens.rotation.y = Math.PI;
  lens.castShadow = false;
  root.add(lens);

  const reticleCap = new THREE.Mesh(new THREE.CircleGeometry(0.04, 14), materials.rubber);
  reticleCap.position.set(0, 0.19, 0.172);
  root.add(reticleCap);

  // Schaft mit Wangenauflage
  const stock = box(0.1, 0.12, 0.4, materials.polymer);
  stock.position.set(0, -0.03, 0.5);
  root.add(stock);

  const cheek = box(0.088, 0.048, 0.24, materials.polymer);
  cheek.position.set(0, 0.04, 0.38);
  root.add(cheek);

  const buttPad = box(0.104, 0.126, 0.028, materials.rubber);
  buttPad.position.set(0, -0.03, 0.706);
  root.add(buttPad);

  const grip = box(0.085, 0.22, 0.115, materials.polymer);
  grip.position.set(0, -0.15, 0.2);
  grip.rotation.x = -0.2;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.048);
  guard.position.set(0, -0.068, 0.16);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.082, 0.165);
  trigger.rotation.x = 0.22;
  root.add(trigger);

  const magazine = box(0.07, 0.13, 0.1, materials.gunmetal);
  magazine.name = 'magazine';
  magazine.position.set(0, -0.12, 0.02);
  root.add(magazine);

  // Kammerstengel (beweglich)
  const bolt = new THREE.Group();
  bolt.name = 'bolt';
  bolt.position.set(0.085, 0.03, 0.14);
  root.add(bolt);

  const handle = cylinder(0.012, 0.012, 0.11, materials.steel, 8);
  handle.rotation.set(0, 0, Math.PI / 2);
  handle.position.set(0.055, 0, 0);
  bolt.add(handle);

  const knob = sphere(0.022, materials.steel, 10);
  knob.position.set(0.11, 0, 0);
  bolt.add(knob);

  // Zweibein
  for (const side of [-1, 1]) {
    const leg = cylinder(0.008, 0.008, 0.3, materials.gunmetal, 6);
    leg.rotation.set(0, 0, side * 0.5);
    leg.position.set(side * 0.07, -0.1, -1.0);
    root.add(leg);

    const foot = sphere(0.014, materials.rubber, 8);
    foot.position.set(side * 0.145, -0.24, -1.0);
    root.add(foot);
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, -1.93);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('sniper'), 1.15);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.15,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt,
    boltRestZ: bolt.position.z,
    boltTravel: 0.075,
    warhead: null,
    core: null,
  };
}

