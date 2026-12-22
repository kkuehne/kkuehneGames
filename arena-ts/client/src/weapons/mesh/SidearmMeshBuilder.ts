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
 * SidearmMeshBuilder - Spitzhacke, Pistole, Schrotflinte und Blaster.
 *
 * Aus WeaponMeshFactory ausgelagert (reines Refactoring, gleiche Geometrie).
 */

export function buildPickaxe(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.034, 0.92, 8), materials.polymer);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.set(0, -0.02, -0.34);
  root.add(shaft);

  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.24, 8), materials.rubber);
  grip.rotation.x = Math.PI / 2;
  grip.position.set(0, -0.02, -0.02);
  root.add(grip);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.13), materials.steel);
  head.position.set(0, 0.16, -0.78);
  root.add(head);

  const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.24, 5), materials.steel);
  spike.rotation.z = -Math.PI / 2;
  spike.position.set(0.32, 0.16, -0.78);
  root.add(spike);

  const band = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 5, 10), materials.accent);
  band.rotation.y = Math.PI / 2;
  band.position.set(0, 0.16, -0.78);
  root.add(band);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.16, -0.9);
  root.add(muzzle);

  const flash = new THREE.Group();
  flash.visible = false;
  root.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 0,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
  };
}

export function buildPistol(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(1.25);

  // Rahmen und Staubdeckelschiene
  const frame = box(0.095, 0.07, 0.3, materials.polymer);
  frame.position.set(0, -0.02, -0.03);
  root.add(frame);

  const underRail = box(0.062, 0.026, 0.16, materials.polymer);
  underRail.position.set(0, -0.062, -0.12);
  root.add(underRail);
  rail(root, materials.gunmetal, -0.08, -0.06, 4, 0.06, 0.026);

  // Schrauben im Rahmen (Feldseite, rechts und links)
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.0485, -0.02, 0.06);
    screwHead(root, materials, side * 0.0485, -0.02, -0.1);
  }

  // Griff, geneigt, mit gummierten Seitenflaechen
  const grip = box(0.085, 0.2, 0.115, materials.polymer);
  grip.position.set(0, -0.135, 0.045);
  grip.rotation.x = -0.26;
  root.add(grip);

  for (const side of [-1, 1]) {
    const panel = box(0.006, 0.14, 0.08, materials.rubber);
    panel.position.set(side * 0.046, -0.135, 0.045);
    panel.rotation.x = -0.26;
    root.add(panel);
  }

  // Magazin im Griff: faehrt beim Nachladen heraus
  const magazine = new THREE.Group();
  magazine.name = 'magazine';
  magazine.position.set(0, -0.24, 0.078);
  magazine.rotation.x = -0.26;
  root.add(magazine);

  const magBody = box(0.07, 0.12, 0.095, materials.gunmetal);
  magBody.position.set(0, 0.07, 0);
  magazine.add(magBody);

  const magBase = box(0.1, 0.024, 0.125, materials.rubber);
  magazine.add(magBase);

  // Beavertail: verhindert, dass der Schlitten in die Hand schneidet
  const beavertail = box(0.05, 0.022, 0.08, materials.polymer);
  beavertail.position.set(0, -0.004, 0.14);
  beavertail.rotation.x = 0.22;
  root.add(beavertail);

  // Abzug und Buegel
  const guard = triggerGuard(materials.steel, 0.05);
  guard.position.set(0, -0.045, -0.015);
  root.add(guard);

  const trigger = box(0.012, 0.05, 0.018, materials.steel);
  trigger.position.set(0, -0.065, -0.012);
  trigger.rotation.x = 0.25;
  root.add(trigger);

  // Schlitten als bewegliche Baugruppe (Kimme, Korn, Lauf sitzen darin)
  const slide = new THREE.Group();
  slide.name = 'slide';
  slide.position.set(0, 0.045, -0.09);
  root.add(slide);

  const slideBody = box(0.105, 0.072, 0.42, materials.steel);
  slide.add(slideBody);

  for (let index = 0; index < 5; index += 1) {
    for (const side of [-1, 1]) {
      const serration = box(0.005, 0.05, 0.012, materials.gunmetal);
      serration.position.set(side * 0.053, 0, 0.1 + index * 0.021);
      slide.add(serration);
    }
  }

  const ejectionPort = box(0.006, 0.032, 0.09, materials.gunmetal);
  ejectionPort.position.set(0.053, 0.006, -0.05);
  slide.add(ejectionPort);

  const frontSight = box(0.012, 0.02, 0.02, materials.gunmetal);
  frontSight.position.set(0, 0.046, -0.19);
  slide.add(frontSight);

  for (const side of [-1, 1]) {
    const rearSight = box(0.02, 0.022, 0.014, materials.gunmetal);
    rearSight.position.set(side * 0.033, 0.046, 0.17);
    slide.add(rearSight);
  }

  const barrel = cylinder(0.024, 0.024, 0.12, materials.gunmetal, 12);
  barrel.position.set(0, 0, -0.245);
  slide.add(barrel);

  hollowMuzzle(slide, materials, -0.305, 0.03);

  // Muendungspunkt fuer Feuer und Licht
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.045, -0.36);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('pistol'), 0.85);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 0.85,
    spin: null,
    heat: null,
    slide,
    slideRestZ: slide.position.z,
    slideTravel: 0.07,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
  };
}

export function buildShotgun(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(1.1);

  const receiver = box(0.15, 0.135, 0.36, materials.steel);
  receiver.position.set(0, 0, 0.05);
  root.add(receiver);
  rail(root, materials.gunmetal, 0.077, -0.05, 6, 0.05, 0.024);

  // Gehaeuse-Schrauben an den Seiten
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.076, 0.03, 0.16);
    screwHead(root, materials, side * 0.076, 0.03, 0.035);
  }

  // Lauf mit Magazinrohr darunter
  const barrel = cylinder(0.048, 0.05, 0.9, materials.steel, 14);
  barrel.position.set(0, 0.05, -0.56);
  root.add(barrel);

  const magTube = cylinder(0.028, 0.028, 0.72, materials.gunmetal, 12);
  magTube.position.set(0, -0.02, -0.5);
  root.add(magTube);

  const tubeCap = cylinder(0.034, 0.034, 0.04, materials.steel, 12);
  tubeCap.position.set(0, -0.02, -0.86);
  root.add(tubeCap);

  hollowMuzzle(root, materials, -1.0, 0.055, 0.05);

  // Repetier-Vorderschaft (beweglich)
  const pump = new THREE.Group();
  pump.name = 'pump';
  pump.position.set(0, -0.02, -0.44);
  root.add(pump);

  const pumpBody = box(0.135, 0.098, 0.26, materials.polymer);
  pump.add(pumpBody);

  for (let index = 0; index < 5; index += 1) {
    const rib = box(0.148, 0.014, 0.016, materials.polymer);
    rib.position.set(0, 0, -0.085 + index * 0.043);
    pump.add(rib);
  }

  // Schaft, Wangenauflage, Kolbenkappe
  const stock = box(0.115, 0.135, 0.36, materials.polymer);
  stock.position.set(0, -0.045, 0.42);
  stock.rotation.x = 0.07;
  root.add(stock);

  const comb = box(0.09, 0.04, 0.2, materials.polymer);
  comb.position.set(0, 0.04, 0.44);
  root.add(comb);

  const buttPad = box(0.118, 0.142, 0.03, materials.rubber);
  buttPad.position.set(0, -0.052, 0.605);
  root.add(buttPad);

  const grip = box(0.08, 0.2, 0.11, materials.polymer);
  grip.position.set(0, -0.14, 0.2);
  grip.rotation.x = -0.3;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.048);
  guard.position.set(0, -0.058, 0.19);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.08, 0.195);
  trigger.rotation.x = 0.25;
  root.add(trigger);

  const bead = sphere(0.013, materials.accent);
  bead.position.set(0, 0.115, -0.9);
  root.add(bead);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.05, -1.04);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('shotgun'), 1.45);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.45,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump,
    pumpRestZ: pump.position.z,
    pumpTravel: 0.13,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
  };
}

export function buildBlaster(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();

  const stock = box(0.14, 0.13, 0.38, materials.polymer);
  stock.position.set(0, -0.005, 0.06);
  root.add(stock);

  const railTop = box(0.06, 0.02, 0.2, materials.gunmetal);
  railTop.position.set(0, 0.075, -0.02);
  root.add(railTop);

  const barrel = cylinder(0.042, 0.055, 1.05, materials.steel, 14);
  barrel.position.set(0, 0.02, -0.66);
  root.add(barrel);

  // Kuehlrippen auf dem Rohr
  for (let index = 0; index < 4; index += 1) {
    const fin = torus(0.055, 0.008, materials.gunmetal, 14);
    fin.position.set(0, 0.02, -0.36 - index * 0.11);
    root.add(fin);
  }

  const emitterHousing = cylinder(0.062, 0.05, 0.12, materials.gunmetal, 14);
  emitterHousing.position.set(0, 0.02, -1.1);
  root.add(emitterHousing);

  const emitter = sphere(0.058, materials.core, 14);
  emitter.position.set(0, 0.02, -1.17);
  emitter.castShadow = false;
  root.add(emitter);

  const grip = box(0.09, 0.24, 0.12, materials.polymer);
  grip.position.set(0, -0.16, 0.09);
  grip.rotation.x = -0.2;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.045);
  guard.position.set(0, -0.06, 0.05);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.082, 0.055);
  trigger.rotation.x = 0.22;
  root.add(trigger);

  const canister = cylinder(0.035, 0.035, 0.16, materials.accent, 12);
  canister.position.set(0.1, -0.02, 0.04);
  root.add(canister);

  // Lueftungsschlitze am Gehaeuse, Schrauben an der Seite
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.071, 0.035, 0.17);
  }
  // Schlitze nur links: rechts sitzt der Kanister
  ventSlots(root, materials, -0.071, -0.01, 0.0, 3, 0.075);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, -1.22);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('blaster'), 1.0);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.0,
    spin: null,
    heat: null,
    slide: null,
    slideRestZ: 0,
    slideTravel: 0,
    pump: null,
    pumpRestZ: 0,
    pumpTravel: 0,
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: materials.core,
  };
}

