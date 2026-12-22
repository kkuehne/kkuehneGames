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
 * LauncherMeshBuilder - Minigun und Raketenwerfer.
 *
 * Aus WeaponMeshFactory ausgelagert (reines Refactoring, gleiche Geometrie).
 */

export function buildMinigun(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.68);
  root.position.z = -0.22;

  const receiver = box(0.24, 0.22, 0.42, materials.steel);
  receiver.position.set(0, 0, 0.16);
  root.add(receiver);

  // Verstaerkungen und Schiene auf dem Gehaeuse
  const receiverRail = box(0.06, 0.022, 0.3, materials.gunmetal);
  receiverRail.position.set(0, 0.12, 0.16);
  root.add(receiverRail);
  rail(root, materials.gunmetal, 0.135, 0.05, 8, 0.058, 0.028);

  for (const side of [-1, 1]) {
    const panel = box(0.012, 0.12, 0.24, materials.gunmetal);
    panel.position.set(side * 0.124, -0.01, 0.18);
    root.add(panel);
  }

  // Schrauben auf den Seitenblechen
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.131, 0.02, 0.24);
    screwHead(root, materials, side * 0.131, -0.04, 0.1);
  }

  // Munitionskasten mit Gurt
  const ammoBox = box(0.16, 0.2, 0.3, materials.polymer);
  ammoBox.position.set(0.23, -0.05, 0.1);
  root.add(ammoBox);

  for (let index = 0; index < 3; index += 1) {
    const link = box(0.06, 0.014, 0.03, materials.gunmetal);
    link.position.set(0.16, 0.03 - index * 0.03, 0.16);
    root.add(link);
  }

  // Laufbuendel mit Kuehlmanschetten
  const rotor = new THREE.Group();
  rotor.position.set(0, 0, -0.62);
  root.add(rotor);

  const hub = cylinder(0.055, 0.055, 0.86, materials.gunmetal, 12);
  rotor.add(hub);

  for (let index = 0; index < 6; index += 1) {
    const angle = (index / 6) * Math.PI * 2;
    const x = Math.cos(angle) * 0.085;
    const y = Math.sin(angle) * 0.085;

    const barrel = cylinder(0.026, 0.026, 1.05, materials.gunmetal, 8);
    barrel.position.set(x, y, 0);
    rotor.add(barrel);

    // gelochte Manschetten: offene Roehren, die mit der Hitze gluehen
    for (const z of [-0.23, 0.23]) {
      const sleeve = cylinder(0.042, 0.042, 0.14, materials.heat, 10, true);
      sleeve.position.set(x, y, z);
      rotor.add(sleeve);
    }
  }

  for (const z of [-0.42, -0.02, 0.3]) {
    const clamp = torus(0.1, 0.012, materials.steel, 18);
    clamp.position.set(0, 0, z);
    rotor.add(clamp);
  }

  const facePlate = cylinder(0.11, 0.11, 0.03, materials.gunmetal, 18);
  facePlate.position.set(0, 0, -0.55);
  rotor.add(facePlate);

  const frontHousing = cylinder(0.13, 0.13, 0.12, materials.steel, 18);
  frontHousing.position.set(0, 0, -0.28);
  root.add(frontHousing);

  const accentRing = torus(0.13, 0.012, materials.accent, 20);
  accentRing.position.set(0, 0, -0.22);
  root.add(accentRing);

  const grip = box(0.085, 0.22, 0.12, materials.polymer);
  grip.position.set(0, -0.2, 0.32);
  grip.rotation.x = -0.15;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.045);
  guard.position.set(0, -0.11, 0.3);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.115, 0.305);
  trigger.rotation.x = 0.2;
  root.add(trigger);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0, -1.18);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('minigun'), 1.1);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.1,
    spin: rotor,
    heat: materials.heat,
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

/**
 * Maschinengewehr (LMG) - nach der Skizze.
 *
 * Merkmale, die das Modell tragen:
 *
 * - **schweres, dunkelgraues Gehaeuse** mit Deckel, Schiene und Seitenblechen
 * - **gestufter Lauf**: drei Absaetze werden nach vorne duenner
 * - **braunes V-Zweibein** unter dem Lauf (Holz, zwei Beine nach aussen)
 * - **sichtbarer Patronengurt**: gold-kupferne Patronen steigen aus dem
 *   Gurtkasten an der rechten Seite ins Gehaeuse
 * - **aufgesetztes Visier/Zielfernrohr** auf der Deckelschiene
 */

export function buildRocket(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.72);
  root.position.z = -0.2;

  // offenes Rohr: sonst verschliesst ein Deckel die Muendung und der
  // Sprengkopf waere in der Egoansicht unsichtbar
  const tube = cylinder(0.145, 0.145, 1.0, materials.steel, 18, true);
  tube.position.set(0, 0.02, -0.3);
  root.add(tube);

  const innerTube = cylinder(0.126, 0.126, 0.98, materials.gunmetal, 18, true);
  innerTube.position.set(0, 0.02, -0.3);
  root.add(innerTube);

  const frontRing = torus(0.145, 0.022, materials.accent, 20);
  frontRing.position.set(0, 0.02, -0.79);
  root.add(frontRing);

  const rearRing = torus(0.145, 0.018, materials.steel, 20);
  rearRing.position.set(0, 0.02, 0.18);
  root.add(rearRing);

  const venturi = cylinder(0.12, 0.155, 0.14, materials.gunmetal, 18);
  venturi.position.set(0, 0.02, 0.26);
  root.add(venturi);

  // Schrauben am Rohr und Lueftungsschlitze am Venturi
  for (const side of [-1, 1] as const) {
    screwHead(root, materials, side * 0.147, 0.02, 0.02);
    ventSlots(root, materials, side * 0.15, 0.02, 0.3, 3, 0.05);
  }

  // Schulterstuetze und Seitenvisier
  const shoulder = box(0.14, 0.2, 0.26, materials.polymer);
  shoulder.position.set(0, -0.06, 0.38);
  shoulder.rotation.x = 0.12;
  root.add(shoulder);

  const pad = box(0.145, 0.2, 0.04, materials.rubber);
  pad.position.set(0, -0.08, 0.52);
  root.add(pad);

  const sightPost = box(0.022, 0.17, 0.05, materials.steel);
  sightPost.position.set(0.15, 0.16, -0.12);
  root.add(sightPost);

  const sightFrame = box(0.055, 0.09, 0.02, materials.gunmetal);
  sightFrame.position.set(0.15, 0.24, -0.12);
  root.add(sightFrame);

  const sightLens = new THREE.Mesh(new THREE.CircleGeometry(0.022, 12), materials.lens);
  // Linse zeigt nach hinten zum Schuetzen - so ist sie auch in der Egoansicht
  // ein leuchtendes Viereck statt eines unsichtbaren Punktes von der Seite.
  sightLens.position.set(0.15, 0.24, -0.109);
  root.add(sightLens);

  const grip = box(0.085, 0.22, 0.12, materials.polymer);
  grip.position.set(0, -0.17, 0.04);
  grip.rotation.x = -0.2;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.045);
  guard.position.set(0, -0.13, 0.0);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.085, 0.005);
  trigger.rotation.x = 0.2;
  root.add(trigger);

  const foregrip = box(0.08, 0.14, 0.09, materials.polymer);
  foregrip.position.set(0, -0.13, -0.5);
  root.add(foregrip);

  // Sprengkopf: sitzt sichtbar in der Muendung, verschwindet beim Schuss
  const warhead = new THREE.Group();
  warhead.name = 'warhead';
  warhead.position.set(0, 0.02, -0.9);
  root.add(warhead);

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.108, 0.32, 14), materials.warhead);
  cone.rotation.x = -Math.PI / 2;
  cone.position.set(0, 0, -0.16);
  cone.castShadow = true;
  warhead.add(cone);

  // Ring statt Scheibe: von hinten bleibt der rote Sprengkopf sichtbar
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.079, 0.014, 8, 16), materials.polymer);
  band.position.set(0, 0, -0.11);
  band.castShadow = true;
  warhead.add(band);

  for (let index = 0; index < 4; index += 1) {
    const fin = box(0.008, 0.055, 0.1, materials.steel);
    fin.position.set(Math.cos((index / 4) * Math.PI * 2) * 0.1, Math.sin((index / 4) * Math.PI * 2) * 0.1, 0.1);
    fin.rotation.z = (index / 4) * Math.PI * 2;
    warhead.add(fin);
  }

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.02, -1.14);
  root.add(muzzle);

  const flash = buildFlash(materials, muzzleFlashColor('rocket'), 1.85);
  muzzle.add(flash);

  return {
    root,
    muzzle,
    flash,
    flashScale: 1.85,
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
    warhead,
    core: null,
  };
}

/** Baut das Modell zu einer Waffe. Unbekannte IDs fallen auf die Pistole zurueck. */
