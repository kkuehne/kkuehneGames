import * as THREE from 'three';

import {
  box,
  cylinder,
  hollowMuzzle,
  roundedBox,
  screwHead,
  sphere,
  torus,
  triggerGuard,
} from './MeshParts.ts';
import { buildFlash, type WeaponModel } from './WeaponModel.ts';
import { WeaponMaterials } from './WeaponMaterials.ts';

/**
 * FlamethrowerMeshBuilder - der Flammenwerfer.
 *
 * Bewusst ohne scharfkantige Quader: Gehaeuse und Visier sind stark gerundete
 * `RoundedBoxGeometry`, Lauf, Flasche und Ventile sind Zylinder, der Schlauch
 * ist eine `TubeGeometry` entlang einer CatmullRomCurve3. Die Skizze gibt die
 * Form vor: Schlauchschlaufe vom hinteren Gehaeuse nach oben zu einer kleinen
 * orangen Spruehdose mit Messingventil, blaues Visier oben, gelochtes Rohr
 * unten mit Pilotflamme.
 */
export function buildFlamethrower(materials: WeaponMaterials): WeaponModel {
  const root = new THREE.Group();
  root.scale.setScalar(0.74);
  root.position.z = -0.2;

  // --- Gehaeuse: dunkler, gebuersteter Waffenstahl ----------------------
  // Radius 45 mm auf 190 mm Breite: das Licht laeuft um die Kante, nichts
  // wirkt wie ein Karton.
  const receiver = roundedBox(0.19, 0.21, 0.52, 0.045, materials.gunmetal, 5);
  receiver.position.set(0, 0.01, 0.04);
  root.add(receiver);

  // Oberere Abdeckung in Polymer, ebenfalls stark gerundet
  const cover = roundedBox(0.16, 0.05, 0.4, 0.024, materials.polymer, 4);
  cover.position.set(0, 0.125, 0.02);
  root.add(cover);

  // Seitliche Griffschalen mit Struktur (gerippter Gummi)
  for (const side of [-1, 1] as const) {
    const panel = roundedBox(0.02, 0.13, 0.26, 0.009, materials.hose, 3);
    panel.position.set(side * 0.096, -0.01, 0.06);
    root.add(panel);
  }

  // Schraubenkoepfe an der Gehaeuseseite
  screwHead(root, materials, -0.096, 0.055, 0.2);
  screwHead(root, materials, -0.096, -0.045, 0.22);
  screwHead(root, materials, 0.096, -0.05, 0.02);

  // --- Blaues Visier oben ----------------------------------------------
  // Gerundetes Metallgehaeuse mit eingelassener Glaslinse. Das Visier sitzt
  // leicht nach vorn geneigt, damit es aus der Egoansicht ins Bild kommt.
  const visorHousing = roundedBox(0.115, 0.07, 0.22, 0.03, materials.gunmetal, 5);
  visorHousing.position.set(0, 0.19, -0.05);
  visorHousing.rotation.x = -0.12;
  root.add(visorHousing);

  const visorGlass = roundedBox(0.085, 0.016, 0.17, 0.007, materials.visor, 3);
  visorGlass.position.set(0, 0.224, -0.052);
  visorGlass.rotation.x = -0.12;
  root.add(visorGlass);

  // Blauer Lichtsaum unter dem Glas - dezentes Emissive, kein Scheinwerfer
  const visorGlow = box(0.07, 0.006, 0.15, materials.visor);
  visorGlow.position.set(0, 0.207, -0.052);
  visorGlow.rotation.x = -0.12;
  root.add(visorGlow);

  // --- Gelochtes Laufrohr unten ----------------------------------------
  // Offener Mantel mit Lochmuster (alphaMap der Hitze-Materialfamilie),
  // darin der eigentliche Lauf. Die Loecher sind vertieft und dunkel.
  // Dunkle Innenhuelse: die Loecher des Mantels zeigen auf sie, nicht ins Licht
  const sleeve = cylinder(0.066, 0.066, 0.5, materials.hose, 18, true);
  sleeve.position.set(0, -0.045, -0.36);
  root.add(sleeve);

  const shroud = cylinder(0.078, 0.072, 0.5, materials.heat, 22, true);
  shroud.position.set(0, -0.045, -0.36);
  root.add(shroud);

  for (const z of [-0.115, -0.605]) {
    const ring = torus(0.077, 0.008, materials.steel, 22);
    ring.position.set(0, -0.045, z);
    root.add(ring);
  }

  // Innenlauf: drei Stufen, an der Spitze hitze-angelaufen
  const barrelSteps: Array<[number, number, number, THREE.Material]> = [
    [0.042, 0.2, -0.48, materials.gunmetal],
    [0.034, 0.18, -0.63, materials.gunmetal],
    [0.028, 0.16, -0.77, materials.nozzle],
  ];
  for (const [radius, length, z, material] of barrelSteps) {
    const step = cylinder(radius, radius, length, material, 14);
    step.position.set(0, -0.045, z);
    root.add(step);
  }

  // --- Duese mit Messing-Zuendventil -----------------------------------
  const nozzle = cylinder(0.05, 0.036, 0.075, materials.nozzle, 16, true);
  nozzle.position.set(0, -0.045, -0.855);
  root.add(nozzle);

  const nozzleRim = torus(0.049, 0.009, materials.brass, 18);
  nozzleRim.position.set(0, -0.045, -0.893);
  root.add(nozzleRim);

  // Zuendventil seitlich am Rohr: kleines Messingrad + Leitung
  const valveBody = cylinder(0.018, 0.018, 0.045, materials.brass, 10);
  valveBody.rotation.z = Math.PI / 2;
  valveBody.position.set(0.062, -0.02, -0.7);
  root.add(valveBody);

  const valveWheel = torus(0.026, 0.007, materials.brass, 14);
  valveWheel.rotation.y = Math.PI / 2;
  valveWheel.position.set(0.088, -0.02, -0.7);
  root.add(valveWheel);

  const valveLine = cylinder(0.007, 0.007, 0.22, materials.brass, 8);
  valveLine.rotation.x = Math.PI / 2;
  valveLine.position.set(0.045, -0.015, -0.57);
  root.add(valveLine);

  // --- Gerippter Schlauch (TubeGeometry entlang CatmullRomCurve3) ------
  // Die Schlaufe steigt hinter dem Gehaeuse hoch und kommt von oben zur
  // Flasche - genau wie auf der Skizze.
  const hoseGroup = new THREE.Group();
  hoseGroup.name = 'hose';
  hoseGroup.position.set(0, 0.02, 0.3);
  root.add(hoseGroup);

  const hoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.05, 0.05, 0.02),
    new THREE.Vector3(0.14, 0.11, 0.05),
    new THREE.Vector3(0.12, 0.15, 0.08),
    new THREE.Vector3(0.075, 0.125, 0.1),
  ]);

  const hose = new THREE.Mesh(
    new THREE.TubeGeometry(hoseCurve, 40, 0.026, 10, false),
    materials.hose
  );
  hose.castShadow = true;
  hoseGroup.add(hose);

  // Binder an beiden Schlauchenden
  for (const t of [0.02, 0.94]) {
    const point = hoseCurve.getPointAt(t);
    const clamp = torus(0.031, 0.007, materials.brass, 14);
    clamp.position.copy(point);
    clamp.rotation.x = Math.PI / 2;
    hoseGroup.add(clamp);
  }

  // --- Orange Gasflasche am Schlauchende -------------------------------
  // Wird beim Nachladen getauscht: Name 'magazine' haengt sie an die
  // bestehende Nachlade-Animation von WeaponAttachment.
  const bottle = new THREE.Group();
  bottle.name = 'magazine';
  bottle.position.set(0.075, -0.03, 0.4);
  root.add(bottle);

  const canister = new THREE.Mesh(
    new THREE.CylinderGeometry(0.062, 0.062, 0.16, 20),
    materials.gasPaint
  );
  canister.castShadow = true;
  canister.position.set(0, 0, 0);
  bottle.add(canister);

  // Gewoelbter Boden und Schulter statt harter Zylinderkanten
  const bottom = sphere(0.062, materials.gasPaint, 18);
  bottom.scale.y = 0.55;
  bottom.position.y = -0.08;
  bottle.add(bottom);

  const shoulder = sphere(0.062, materials.gasPaint, 18);
  shoulder.scale.y = 0.7;
  shoulder.position.y = 0.08;
  bottle.add(shoulder);

  // Metallkragen unten und Messingventil oben
  const collar = torus(0.06, 0.012, materials.steel, 20);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = -0.075;
  bottle.add(collar);

  const valveStem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.016, 0.05, 10),
    materials.brass
  );
  valveStem.castShadow = true;
  valveStem.position.y = 0.145;
  bottle.add(valveStem);

  const valveCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.026, 0.022, 0.028, 10),
    materials.brass
  );
  valveCap.castShadow = true;
  valveCap.position.y = 0.175;
  bottle.add(valveCap);

  // Spruehkopf: schraeg nach vorn, wie eine Spruehdose
  const sprayHead = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.06, 8),
    materials.brass
  );
  sprayHead.castShadow = true;
  sprayHead.rotation.x = Math.PI / 2.6;
  sprayHead.position.set(0, 0.19, -0.03);
  bottle.add(sprayHead);

  // Halter: verbindet die Flasche mit dem gerundeten Rueckenabschluss
  const bracket = roundedBox(0.085, 0.075, 0.07, 0.018, materials.gunmetal, 3);
  bracket.position.set(0, -0.02, 0.335);
  root.add(bracket);

  const strut = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 0.08, 8),
    materials.gunmetal
  );
  strut.castShadow = true;
  strut.rotation.z = Math.PI / 2;
  strut.position.set(0.037, -0.03, 0.36);
  root.add(strut);

  // --- Griff, Abzug, Rueckseite ----------------------------------------
  const grip = roundedBox(0.075, 0.19, 0.1, 0.03, materials.polymer, 4);
  grip.position.set(0, -0.17, 0.24);
  grip.rotation.x = -0.2;
  root.add(grip);

  // Gerippte Gummiauflage am Griff
  const gripPad = roundedBox(0.077, 0.11, 0.045, 0.012, materials.hose, 3);
  gripPad.position.set(0, -0.16, 0.28);
  gripPad.rotation.x = -0.2;
  root.add(gripPad);

  const guard = triggerGuard(materials.brass, 0.045);
  guard.position.set(0, -0.1, 0.25);
  root.add(guard);

  const trigger = box(0.012, 0.045, 0.018, materials.brass);
  trigger.position.set(0, -0.15, 0.25);
  trigger.rotation.x = 0.2;
  root.add(trigger);

  // Gerundeter Rueckenabschluss (kein harter Kasten)
  const rearCap = roundedBox(0.15, 0.16, 0.05, 0.022, materials.gunmetal, 4);
  rearCap.position.set(0, 0.01, 0.3);
  root.add(rearCap);

  // --- Muendung und Pilotflamme ----------------------------------------
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, -0.045, -0.93);
  root.add(muzzle);

  // Dauerhaft brennende Pilotflamme: blauer Kern, orange Spitze
  const pilot = new THREE.Group();
  pilot.name = 'pilotFlame';

  const pilotCore = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8), materials.flame);
  pilot.add(pilotCore);

  for (let index = 0; index < 3; index += 1) {
    const tongue = new THREE.Mesh(
      new THREE.ConeGeometry(0.016 - index * 0.003, 0.07 + index * 0.02, 6),
      materials.flame
    );
    tongue.rotation.x = -Math.PI / 2;
    tongue.position.set(0, 0, -0.04 - index * 0.025);
    pilot.add(tongue);
  }

  const pilotHalo = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.006, 6, 12), materials.flame);
  pilotHalo.position.z = 0.005;
  pilot.add(pilotHalo);

  pilot.traverse((child) => {
    child.castShadow = false;
    child.receiveShadow = false;
    child.renderOrder = 4;
  });
  muzzle.add(pilot);

  // Kurzer Zuendblitz beim Schuss (wird vom Modell ein-/ausgeblendet)
  const flash = buildFlash(materials, 0xffb066, 0.55);
  muzzle.add(flash);

  // Hohle Muendung als dunkler Innenkreis, damit das Rohr nicht zu ist
  hollowMuzzle(root, materials, -0.9, 0.03, -0.045);

  return {
    root,
    muzzle,
    flash,
    flashScale: 0.55,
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
    magazine: bottle,
    magazineTravel: 0.23,
    lens: materials.visor,
    ejectPort: null,
    heatBarrel: null,
    pilotFlame: pilot,
    hose: hoseGroup,
    bottle,
  };
}
