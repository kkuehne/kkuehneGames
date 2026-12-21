#!/usr/bin/env node
/**
 * Prueft Liege-Stellung, Zweibein-Auflage und Ausdauer.
 *
 * Geprueft wird, was sonst erst im Gefecht auffaellt:
 * - `CharacterMotor.isProne` schaltet um und steht beim Respawn wieder auf
 * - `isWeaponMounted` erkennt Liegen sowie Kanten auf Brusthoehe (0,75-1,55 m)
 * - die Sniper macht freihaendig 65 und aufgelegt 105 Schaden
 * - das LMG feuert aufgelegt 15 % schneller
 * - Ausdauer: Sprint -18/s, Waffen im Stehen kosten, aufgelegt 0 (Regen +22/s)
 * - unter 15 % ist Sprinten gesperrt
 *
 * Aufruf: pnpm test:prone
 */

import { CharacterMotor } from '../server/src/rooms/CharacterMotor.ts';
import { SniperWeapon } from '../server/src/weapons/SniperWeapon.ts';
import { LmgWeapon } from '../server/src/weapons/LmgWeapon.ts';
import type { FireContext, ShotSpec } from '../server/src/weapons/BaseWeapon.ts';
import { WEAPONS } from '../shared/weapons/WeaponTypes.ts';
import {
  WEAPON_MOUNT,
  isWeaponMounted,
  isValidMountSurface,
  type WallProbe,
} from '../shared/weapons/WeaponMount.ts';
import {
  ENDURANCE,
  canSprint,
  enduranceDrainPerSecond,
  isExhausted,
  isHeavyWeapon,
  updateEndurance,
} from '../shared/movement/Endurance.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: string | number | boolean): void {
  console.log(
    `[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`
  );
  if (!condition) failures.push(label);
}

function close(actual: number, expected: number, epsilon = 1e-6): boolean {
  return Math.abs(actual - expected) <= epsilon;
}

// --- Liege-Stellung ------------------------------------------------------
console.log('');
console.log('-- Liege-Stellung --');

const motor = new CharacterMotor(0);
check('startet stehend', motor.isProne === false);
check('erster C-Druck legt hin', motor.toggleProne() === true && motor.isProne === true);
check('zweiter C-Druck steht auf', motor.toggleProne() === false && motor.isProne === false);

motor.setProne(true);
check('setProne(true) liegt', motor.isProne === true);
motor.reset(0);
check('Respawn steht wieder', motor.isProne === false, motor.isProne);

// --- Zweibein-Auflage ----------------------------------------------------
console.log('');
console.log('-- Zweibein-Auflage --');

const chestHeight: WallProbe = { kind: 'arena', distance: 0.9, height: 1.2 };
const crouchHeight: WallProbe = { kind: 'crate', distance: 0.7, height: 0.55 };
const tooFar: WallProbe = { kind: 'piece', distance: 1.3, height: 1.1 };

check(
  'Sniper im Liegen ist aufgelegt',
  isWeaponMounted({ weaponId: 'sniper', prone: true, zoomed: false }) === true
);
check(
  'LMG an einer Kante auf Brusthoehe ist aufgelegt',
  isWeaponMounted({ weaponId: 'lmg', prone: false, zoomed: true, probe: chestHeight }) === true
);
check(
  'ohne Zoom keine stehende Auflage',
  isWeaponMounted({ weaponId: 'sniper', prone: false, zoomed: false, probe: chestHeight }) === false
);
check(
  'zu weit weg ist keine Auflage',
  isWeaponMounted({ weaponId: 'sniper', prone: false, zoomed: true, probe: tooFar }) === false
);
check(
  'zu niedrige Kante ist keine Auflage',
  isWeaponMounted({ weaponId: 'lmg', prone: false, zoomed: true, probe: crouchHeight }) === false
);
check(
  'Pistole laesst sich nicht auflegen',
  isWeaponMounted({ weaponId: 'pistol', prone: true, zoomed: true, probe: chestHeight }) === false
);
check(
  'Spieler sind keine Auflage',
  isValidMountSurface({ kind: 'player', distance: 0.5, height: 1.2 }) === false
);
check(
  'Grenzen: 0,75 m und 1,55 m zaehlen',
  isValidMountSurface({ kind: 'piece', distance: 1.0, height: 0.75 }) === true &&
    isValidMountSurface({ kind: 'piece', distance: 1.0, height: 1.55 }) === true
);
check(
  'Grenze 1,1 m ist strikt',
  isValidMountSurface({ kind: 'piece', distance: WEAPON_MOUNT.maxWallDistance, height: 1.2 }) ===
    false
);

// --- Sniper-Schaden ------------------------------------------------------
console.log('');
console.log('-- Sniper-Schaden --');

function fireOnce(
  weapon: SniperWeapon | LmgWeapon,
  at: number,
  options: { zoomed?: boolean; mounted?: boolean; prone?: boolean }
): ShotSpec | null {
  let captured: ShotSpec | null = null;
  const context: FireContext = {
    origin: { x: 0, y: 0, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    ownerId: 'test',
    color: 0xffffff,
    weaponId: weapon.id,
    zoom: options.zoomed === true,
    mounted: options.mounted === true,
    prone: options.prone === true,
    spawn: (shot) => {
      captured = shot;
    },
  };

  weapon.tryFire(at, context);
  return captured;
}

const sniper = new SniperWeapon();
const standing = fireOnce(sniper, 0, { zoomed: true, mounted: false });
check('Sniper freihaendig: 65 Schaden', standing?.damage === 65, standing?.damage);

const mountedShot = fireOnce(new SniperWeapon(), 0, { zoomed: true, mounted: true });
check('Sniper aufgelegt: 105 Schaden', mountedShot?.damage === 105, mountedShot?.damage);

const proneShot = fireOnce(new SniperWeapon(), 0, { zoomed: true, prone: true });
check('Sniper im Liegen: 105 Schaden', proneShot?.damage === 105, proneShot?.damage);

check(
  'Sniper freihaendig streut staerker',
  (standing?.damage ?? 0) === WEAPON_MOUNT.sniperUnsupportedDamage
);

// --- LMG-Feuerrate -------------------------------------------------------
console.log('');
console.log('-- LMG aufgelegt --');

const lmgSupported = new LmgWeapon();
const first = fireOnce(lmgSupported, 0, { zoomed: true, mounted: true });
const second = fireOnce(lmgSupported, 130, { zoomed: true, mounted: true });
check('LMG feuert aufgelegt nach 130 ms erneut', first !== null && second !== null);

const lmgFree = new LmgWeapon();
const freeFirst = fireOnce(lmgFree, 0, { zoomed: true });
const freeSecond = fireOnce(lmgFree, 130, { zoomed: true });
check('LMG freihaendig wartet 145 ms', freeFirst !== null && freeSecond === null);

// --- Ausdauer ------------------------------------------------------------
console.log('');
console.log('-- Ausdauer --');

check('Sprint kostet 18/s', enduranceDrainPerSecond({ sprinting: true }) === 18);
check(
  'Feuern + Zielen im Stehen kosten 22/s',
  enduranceDrainPerSecond({
    firingHeavy: true,
    zoomingHeavy: true,
    supported: false,
  }) === 22
);
check(
  'aufgelegt kosten Waffen 0/s',
  enduranceDrainPerSecond({
    firingHeavy: true,
    zoomingHeavy: true,
    supported: true,
  }) === 0
);

check('1 s Sprint: 82 Ausdauer', close(updateEndurance(100, 1, { sprinting: true }), 82));
check(
  '1 s mit aufgelegter Waffe: +22',
  close(updateEndurance(50, 1, { firingHeavy: true, supported: true }), 72)
);
check(
  '2 s schweres Feuer im Stehen: 100 - 44',
  close(updateEndurance(100, 2, { firingHeavy: true, zoomingHeavy: true }), 56)
);
check('Ausdauer bleibt bei 0..100', updateEndurance(0, 5, {}) === ENDURANCE.max);

check('Sprint ab 15 % erlaubt', canSprint(15) === true);
check('Sprint unter 15 % gesperrt', canSprint(14.9) === false);
check('isExhausted unter 15 %', isExhausted(14.9) === true && isExhausted(15) === false);
check(
  'schwere Waffen: lmg, minigun, sniper, rocket',
  isHeavyWeapon('lmg') &&
    isHeavyWeapon('minigun') &&
    isHeavyWeapon('sniper') &&
    isHeavyWeapon('rocket') &&
    !isHeavyWeapon('shotgun')
);

// --- Ergebnis ------------------------------------------------------------
console.log('');
if (failures.length > 0) {
  console.error(`FEHLGESCHLAGEN: ${failures.length} Pruefung(en)`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exitCode = 1;
} else {
  console.log('Alle Pruefungen bestanden.');
}
