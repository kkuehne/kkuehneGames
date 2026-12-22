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
 * LmgMeshBuilder - das Maschinengewehr mit Gurt und Zweibein.
 *
 * Aus WeaponMeshFactory ausgelagert (reines Refactoring, gleiche Geometrie).
 */

export function buildLmg(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.74);
  root.position.z = -0.2;

  // --- Gehaeuse ----------------------------------------------------------
  // Gerundete Kanten (Radius 25 mm): das Licht laeuft ueber die Rundung, statt
  // an einer harten Kante zu brechen.
  const receiver = roundedBox(0.2, 0.2, 0.66, 0.025, materials.gunmetal, 4);
  receiver.position.set(0, 0, 0.08);
  root.add(receiver);

  const cover = roundedBox(0.17, 0.06, 0.5, 0.025, materials.polymer, 3);
  cover.position.set(0, 0.125, 0.06);
  root.add(cover);
  rail(root, materials.gunmetal, 0.163, -0.08, 9, 0.05, 0.03);

  for (const side of [-1, 1]) {
    const panel = box(0.012, 0.13, 0.34, materials.polymer);
    panel.position.set(side * 0.104, -0.01, 0.12);
    root.add(panel);
  }

  // --- Runder Kuehlmantel um den Lauf ------------------------------------
  // Offenes Rohr: man sieht den Lauf darin, die dunklen Ringe unterbrechen die
  // Flaeche und lesen sich als Lueftungsschlitze.
  const shroud = cylinder(0.088, 0.082, 0.36, materials.gunmetal, 20, true);
  shroud.position.set(0, 0.004, -0.36);
  root.add(shroud);

  const shroudRear = torus(0.086, 0.009, materials.steel, 20);
  shroudRear.position.set(0, 0.004, -0.185);
  root.add(shroudRear);

  const shroudFront = torus(0.083, 0.009, materials.steel, 20);
  shroudFront.position.set(0, 0.004, -0.538);
  root.add(shroudFront);

  for (let index = 0; index < 5; index += 1) {
    const ring = torus(0.089, 0.0075, materials.rubber, 20);
    ring.position.set(0, 0.004, -0.235 - index * 0.062);
    root.add(ring);
  }

  // --- Gestufter Lauf ----------------------------------------------------
  const barrelSteps: Array<[number, number, number]> = [
    [0.052, 0.18, -0.54],
    [0.042, 0.18, -0.7],
    [0.032, 0.16, -0.85],
  ];
  for (const [radius, length, z] of barrelSteps) {
    // Innenlauf in gluehfähigem Material: kalt wie Gunmetal, heiss dunkelrot
    const step = cylinder(radius, radius, length, materials.barrelGlow, 12);
    step.position.set(0, 0, z);
    root.add(step);
  }

  // Ring am Kuehlmantel in Spielerfarbe
  const barrelRing = torus(0.09, 0.011, materials.accent, 20);
  barrelRing.position.set(0, 0.004, -0.56);
  root.add(barrelRing);

  // --- Braunes V-Zweibein unter dem Lauf ---------------------------------
  const bipodMount = box(0.07, 0.06, 0.07, materials.gunmetal);
  bipodMount.position.set(0, -0.085, -0.5);
  root.add(bipodMount);

  for (const side of [-1, 1] as const) {
    const leg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.017, 0.36, 6),
      materials.wood
    );
    leg.castShadow = true;
    // Fuss weiter aussen als die Aufhaengung -> V von vorne gesehen
    leg.position.set(side * 0.06, -0.21, -0.5);
    leg.rotation.z = side * 0.5;
    root.add(leg);

    const foot = sphere(0.02, materials.rubber, 6);
    foot.position.set(side * 0.145, -0.36, -0.5);
    root.add(foot);
  }

  // --- Patronengurt: 15 Glieder, frei haengend ---------------------------
  // Kein Kasten mehr: der Gurt kommt direkt aus der Zufuehrung an der rechten
  // Gehaeuseseite und haengt in einem Bogen nach unten. Die Glieder sind
  // einzeln adressierbar, damit der Animator sie beim Feuern von hinten
  // ausblenden kann (der Gurt wird kuerzer).
  const feedTray = box(0.055, 0.08, 0.15, materials.gunmetal);
  feedTray.position.set(0.092, 0.025, 0.0);
  root.add(feedTray);

  // Schrauben an der Gehaeuseseite (gegenueber der Gurtzufuehrung)
  screwHead(root, materials, -0.101, 0.03, 0.2);
  screwHead(root, materials, -0.101, -0.03, 0.31);

  const feedLid = box(0.06, 0.018, 0.15, materials.gunmetal);
  feedLid.position.set(0.092, 0.072, 0.0);
  root.add(feedLid);

  const beltPivot = new THREE.Object3D();
  beltPivot.position.set(0.104, 0.028, 0.01);
  root.add(beltPivot);

  const BELT_LINKS = 15;
  const beltCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.03, -0.17, 0.045),
    new THREE.Vector3(0.07, -0.35, 0.13),
    new THREE.Vector3(0.108, -0.43, 0.26),
  ]);

  const beltLinks: THREE.Object3D[] = [];
  const linkTangent = new THREE.Vector3();
  const linkDown = new THREE.Vector3(0, -1, 0);
  const linkQuaternion = new THREE.Quaternion();

  for (let index = 0; index < BELT_LINKS; index += 1) {
    const t = index / (BELT_LINKS - 1);
    const link = new THREE.Group();
    link.position.copy(beltCurve.getPointAt(t));
    // Die Kette laeuft entlang der Kurve: lokal zeigt -Y weiter zum Ende.
    beltCurve.getTangentAt(t, linkTangent);
    linkQuaternion.setFromUnitVectors(linkDown, linkTangent.normalize());
    link.quaternion.copy(linkQuaternion);

    // Patrone quer zur Kette (Achse entlang der lokalen Z-Achse)
    const cartridge = cylinder(0.0185, 0.0185, 0.075, materials.brass, 8);
    link.add(cartridge);

    const bullet = new THREE.Mesh(new THREE.ConeGeometry(0.0185, 0.032, 8), materials.brass);
    bullet.rotation.x = -Math.PI / 2;
    bullet.position.z = -0.052;
    link.add(bullet);

    // Gurtglied hinter der Patrone haelt sie in der Kette
    const clamp = box(0.034, 0.034, 0.012, materials.gunmetal);
    clamp.position.z = 0.018;
    link.add(clamp);

    beltPivot.add(link);
    beltLinks.push(link);
  }

  // --- Ladehebel an der rechten Seite ----------------------------------
  const charge = new THREE.Group();
  charge.name = 'chargeHandle';
  charge.position.set(0.106, 0.088, 0.21);
  root.add(charge);

  // Schiene, auf der der Hebel laeuft (macht die Bewegung lesbar)
  const chargeTrack = box(0.016, 0.014, 0.12, materials.polymer);
  chargeTrack.position.set(0.104, 0.088, 0.21);
  root.add(chargeTrack);

  const chargeArm = box(0.05, 0.024, 0.03, materials.steel);
  chargeArm.position.set(0.028, 0, 0);
  charge.add(chargeArm);

  // Runder Griff statt Quader: liest sich als Knauf eines Ladehebels
  const chargeKnob = new THREE.Mesh(
    new THREE.CylinderGeometry(0.027, 0.027, 0.055, 10),
    materials.steel
  );
  chargeKnob.rotation.z = Math.PI / 2;
  chargeKnob.position.set(0.062, 0, 0);
  chargeKnob.castShadow = true;
  charge.add(chargeKnob);

  // Auswurfklappe: von hier fliegen die Huelsen nach rechts hinaus
  const ejectPort = new THREE.Object3D();
  ejectPort.position.set(0.112, 0.066, -0.16);
  root.add(ejectPort);

  const ejectLips = box(0.022, 0.034, 0.13, materials.gunmetal);
  ejectLips.position.set(0.102, 0.064, -0.16);
  root.add(ejectLips);

  // Dunkler Schlitz in der Klappe - liest sich als Oeffnung
  const ejectSlot = box(0.008, 0.018, 0.1, materials.polymer);
  ejectSlot.position.set(0.113, 0.064, -0.16);
  root.add(ejectSlot);

  // --- Zielfernrohr mit Ringen, Tuermen und Linse ------------------------
  for (const z of [-0.1, 0.09]) {
    const mount = box(0.03, 0.075, 0.03, materials.steel);
    mount.position.set(0, 0.145, z);
    root.add(mount);
  }

  // offenes Rohr: die Linsen liegen als Glas in den Enden, sonst deckt der
  // Zylinderdeckel genau die schimmernde Flaeche ab
  const scope = cylinder(0.045, 0.045, 0.24, materials.gunmetal, 12, true);
  scope.position.set(0, 0.2, 0);
  root.add(scope);

  // Zwei Montage-Ringe um das Rohr
  for (const z of [-0.07, 0.075]) {
    const ring = torus(0.05, 0.011, materials.steel, 16);
    ring.position.set(0, 0.2, z);
    root.add(ring);
  }

  const scopeBack = torus(0.045, 0.008, materials.steel, 14);
  scopeBack.position.set(0, 0.2, 0.115);
  root.add(scopeBack);

  // Verstelltuereme: Hoehe oben, Seite rechts
  const elevationTurret = new THREE.Mesh(
    new THREE.CylinderGeometry(0.021, 0.021, 0.032, 10),
    materials.steel
  );
  elevationTurret.position.set(0, 0.252, 0.012);
  root.add(elevationTurret);

  const windageTurret = new THREE.Mesh(
    new THREE.CylinderGeometry(0.019, 0.019, 0.028, 10),
    materials.steel
  );
  windageTurret.rotation.z = Math.PI / 2;
  windageTurret.position.set(0.056, 0.2, 0.012);
  root.add(windageTurret);

  const lensRim = torus(0.037, 0.007, materials.steel, 18);
  lensRim.position.set(0, 0.2, -0.118);
  root.add(lensRim);

  const frontLens = new THREE.Mesh(new THREE.CircleGeometry(0.036, 18), materials.lens);
  frontLens.position.set(0, 0.2, -0.121);
  frontLens.rotation.y = Math.PI;
  root.add(frontLens);

  // Okular: dieselbe schimmernde Glasflaeche von hinten - in der Egoansicht
  // schaut der Spieler genau darauf.
  const rearLens = new THREE.Mesh(new THREE.CircleGeometry(0.031, 18), materials.lens);
  rearLens.position.set(0, 0.2, 0.117);
  root.add(rearLens);

  // --- Griff, Abzug, Kolben ---------------------------------------------
  const grip = roundedBox(0.075, 0.2, 0.11, 0.025, materials.polymer, 3);
  grip.position.set(0, -0.17, 0.3);
  grip.rotation.x = -0.18;
  root.add(grip);

  const guard = triggerGuard(materials.steel, 0.045);
  guard.position.set(0, -0.1, 0.29);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.steel);
  trigger.position.set(0, -0.15, 0.29);
  trigger.rotation.x = 0.2;
  root.add(trigger);

  const stock = curvedStock(materials);
  root.add(stock);

  const buttPad = roundedBox(0.104, 0.15, 0.028, 0.012, materials.rubber, 2);
  buttPad.position.set(0, -0.012, 0.612);
  buttPad.rotation.x = 0.05;
  root.add(buttPad);

  // --- Abgestufte Muendungsbremse ---------------------------------------
  // Drei Ringe werden nach vorne kleiner, dazwischen liegen die seitlichen
  // Auslassschlitze - von der Seite die typische Stufenform.
  const brakeSteps: Array<[number, number, boolean]> = [
    [0.058, 0.032, false],
    [0.05, 0.026, true],
    [0.056, 0.03, false],
    [0.045, 0.026, true],
    [0.038, 0.022, false],
  ];
  let brakeZ = -0.948;
  for (const [radius, length, bright] of brakeSteps) {
    const step = cylinder(
      radius,
      radius * 1.06,
      length,
      bright ? materials.steel : materials.gunmetal,
      12
    );
    step.position.set(0, 0, brakeZ);
    root.add(step);
    brakeZ -= length * 0.94;
  }

  // Seitliche Auslassschlitze, sichtbar ueber den Ringdurchmesser hinaus
  for (const side of [-1, 1] as const) {
    for (let index = 0; index < 3; index += 1) {
      const slot = box(0.02, 0.03, 0.016, materials.polymer);
      slot.position.set(side * 0.048, 0, -0.958 - index * 0.026);
      root.add(slot);
    }
  }

  // --- Muendung ---------------------------------------------------------
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0, -1.02);
  root.add(muzzle);

  // Sternfoermiges Muendungsfeuer statt eines einfachen Kegels
  const flash = buildLmgFlash(materials);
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
    bolt: null,
    boltRestZ: 0,
    boltTravel: 0,
    warhead: null,
    core: null,
    belt: { pivot: beltPivot, links: beltLinks },
    charge,
    chargeRestZ: 0.16,
    chargeTravel: 0.085,
    lens: materials.lens,
    ejectPort,
    heatBarrel: materials.barrelGlow,
  };
}

