#!/usr/bin/env node
/**
 * Prueft den WeaponAnimator (Maschinengewehr-Kleinteile) ohne Browser:
 *
 * - Gurt: 15 Glieder, wird mit dem Magazin kuerzer, reisst nie ganz ab
 * - Ladehebel: schnappt pro Schuss zurueck und kehrt in die Ruheposition
 * - Linse: schimmert (Emissive und Glanz aendern sich)
 * - Pendel: im Laufen schwingt der Gurt staerker als im Stand
 *
 * Aufruf: pnpm test:anim
 */

import * as THREE from 'three';

import { WeaponAnimator } from '../client/src/weapons/WeaponAnimator.ts';
import type { WeaponModel } from '../client/src/weapons/WeaponMeshFactory.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

/** Minimales Modell: nur die Teile, die der Animator anfasst. */
function makeModel(linkCount = 15): {
  model: WeaponModel;
  links: THREE.Object3D[];
  pivot: THREE.Object3D;
  charge: THREE.Object3D;
  lens: THREE.MeshStandardMaterial;
  barrel: THREE.MeshStandardMaterial;
} {
  const pivot = new THREE.Object3D();
  pivot.position.set(0.1, 0.03, 0.01);

  const links: THREE.Object3D[] = [];
  for (let index = 0; index < linkCount; index += 1) {
    const link = new THREE.Object3D();
    const cartridge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.07, 6),
      new THREE.MeshStandardMaterial()
    );
    link.add(cartridge);
    pivot.add(link);
    links.push(link);
  }

  const charge = new THREE.Object3D();
  charge.position.set(0.1, 0.09, 0.21);

  const lens = new THREE.MeshStandardMaterial({
    color: 0x0b2b3d,
    emissive: 0x5ec8ff,
    emissiveIntensity: 1.1,
    roughness: 0.06,
  });

  // Innenlauf, der bei Dauerfeuer glueht
  const barrel = new THREE.MeshStandardMaterial({
    color: 0x2c333f,
    emissive: 0xff3a00,
    emissiveIntensity: 0,
  });

  const model = {
    root: new THREE.Group(),
    muzzle: new THREE.Object3D(),
    flash: new THREE.Group(),
    flashScale: 1,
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
    belt: { pivot, links },
    charge,
    chargeRestZ: 0.21,
    chargeTravel: 0.085,
    lens,
    ejectPort: new THREE.Object3D(),
    heatBarrel: barrel,
  } as WeaponModel;

  return { model, links, pivot, charge, lens, barrel };
}

function visibleLinks(links: THREE.Object3D[]): number {
  return links.filter((link) => link.visible).length;
}

/** Ein paar Frames laufen lassen. */
function run(animator: WeaponAnimator, seconds: number, steps = 60): void {
  const delta = seconds / steps;
  for (let index = 0; index < steps; index += 1) animator.update(delta);
}

// --- Gurtlaenge ----------------------------------------------------------
console.log('-- Patronengurt --');
{
  const { model, links } = makeModel();
  const animator = new WeaponAnimator();
  animator.setModel(model);

  check('voller Gurt zeigt alle 15 Glieder', visibleLinks(links) === 15, String(visibleLinks(links)));

  animator.setAmmoRatio(0.5);
  check('halbes Magazin: rund die Haelfte sichtbar', visibleLinks(links) === 8, String(visibleLinks(links)));

  animator.setAmmoRatio(0);
  check('leeres Magazin: ein Glied bleibt als Rest', visibleLinks(links) === 1, String(visibleLinks(links)));

  animator.setAmmoRatio(1);
  check('nach dem Nachladen wieder alle', visibleLinks(links) === 15, String(visibleLinks(links)));

  // Ein Schuss bei 50 Schuss Magazin nimmt 1/50 - erst nach ein paar Schuessen
  // verschwindet ein Glied.
  const before = visibleLinks(links);
  for (let shot = 0; shot < 4; shot += 1) animator.onShot(1 / 50);
  check('vier Schuesse: Gurt wird kuerzer', visibleLinks(links) === before - 1, `${before} -> ${visibleLinks(links)}`);
}

// --- Ladehebel -----------------------------------------------------------
console.log('');
console.log('-- Ladehebel --');
{
  const { model, charge } = makeModel();
  const animator = new WeaponAnimator();
  animator.setModel(model);
  run(animator, 0.2);

  const rest = charge.position.z;
  check('Ruheposition stimmt mit dem Modell', Math.abs(rest - 0.21) < 1e-6, String(rest));

  animator.onShot(1 / 50);
  animator.update(0.001);
  check('nach dem Schuss faehrt der Hebel zurueck', charge.position.z > rest + 0.05, String(charge.position.z));

  run(animator, 0.25);
  check('danach sitzt er wieder vorn', Math.abs(charge.position.z - rest) < 1e-6, String(charge.position.z));
}

// --- Linse ---------------------------------------------------------------
console.log('');
console.log('-- Zielfernrohr-Linse --');
{
  const { model, lens } = makeModel();
  const animator = new WeaponAnimator();
  animator.setModel(model);

  const samples: number[] = [];
  for (let index = 0; index < 40; index += 1) {
    animator.update(0.05);
    samples.push(lens.emissiveIntensity);
  }

  const min = Math.min(...samples);
  const max = Math.max(...samples);
  check('Emissive schwingt (Schimmer)', max - min > 0.15, `${min.toFixed(2)} .. ${max.toFixed(2)}`);
  check('Linse bleibt im sichtbaren Bereich', min > 0.5 && max < 2, `${min.toFixed(2)} / ${max.toFixed(2)}`);
}

// --- Pendel --------------------------------------------------------------
console.log('');
console.log('-- Gurt pendelt --');
{
  const { model, pivot } = makeModel();

  const still = new WeaponAnimator();
  still.setModel(model);
  still.setMotion(0);
  run(still, 1.5);
  const stillAngle = Math.abs(pivot.rotation.z);

  const walking = new WeaponAnimator();
  walking.setModel(model);
  walking.setMotion(1);
  let maxWalk = 0;
  for (let index = 0; index < 90; index += 1) {
    walking.update(1 / 60);
    maxWalk = Math.max(maxWalk, Math.abs(pivot.rotation.z), Math.abs(pivot.rotation.x));
  }

  check('im Stand pendelt der Gurt nur leicht', stillAngle < 0.12, stillAngle.toFixed(3));
  check('im Laufen deutlich staerker', maxWalk > 0.2, maxWalk.toFixed(3));
  check('Pendel bleibt in plausiblen Grenzen', maxWalk < 0.6, maxWalk.toFixed(3));
}

// --- Laufhitze -----------------------------------------------------------
console.log('');
console.log('-- Laufhitze --');
{
  const { model, barrel } = makeModel();
  const animator = new WeaponAnimator();
  animator.setModel(model);

  check('kalt: keine Emissive-Stufe', barrel.emissiveIntensity === 0, String(barrel.emissiveIntensity));

  for (let shot = 0; shot < 10; shot += 1) animator.onShot(1 / 50);
  animator.update(1 / 60);
  const warm = barrel.emissiveIntensity;
  check('nach 10 Schuessen glueht der Lauf', warm > 0.2 && warm < 1, String(warm));

  for (let shot = 0; shot < 10; shot += 1) animator.onShot(1 / 50);
  animator.update(1 / 60);
  check('nach 20 Schuessen heller', barrel.emissiveIntensity > warm, `${warm} -> ${barrel.emissiveIntensity}`);
  check('Hitze bleibt gedeckelt (max 1)', animator.heatRatio <= 1, String(animator.heatRatio));

  // Abkuehlen: 4 s ohne Schuss
  for (let frame = 0; frame < 240; frame += 1) animator.update(1 / 60);
  check('nach 4 s wieder kalt', barrel.emissiveIntensity < 0.02, String(barrel.emissiveIntensity));
  check('Hitze auf 0', animator.heatRatio === 0, String(animator.heatRatio));
}

// --- Salvenende (Pulverdampf) --------------------------------------------
console.log('');
console.log('-- Salvenende --');
{
  const { model } = makeModel();
  const animator = new WeaponAnimator();
  animator.setModel(model);

  // Kurze Salve: kein Dampf
  for (let shot = 0; shot < 5; shot += 1) {
    animator.onShot(1 / 50);
    animator.update(0.145);
  }
  for (let frame = 0; frame < 30; frame += 1) animator.update(1 / 60);
  check('kurze Salve meldet kein Ende', animator.consumeBurstEnd() === false);

  // Lange Salve (12 Schuesse), dann Pause
  for (let shot = 0; shot < 12; shot += 1) {
    animator.onShot(1 / 50);
    animator.update(0.145);
  }
  for (let frame = 0; frame < 30; frame += 1) animator.update(1 / 60);
  check('lange Salve meldet genau einmal Ende', animator.consumeBurstEnd() === true);
  check('das Signal ist danach weg', animator.consumeBurstEnd() === false);
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}

console.log('Gurt, Ladehebel und Linsenschimmer sind sauber.');
