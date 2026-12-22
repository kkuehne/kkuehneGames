#!/usr/bin/env node
/**
 * Prueft den Flammenwerfer.
 *
 * - Kegel: 8,5 m Reichweite, 44 Grad Oeffnung, kurze Distanz trifft
 * - Tank: 100, 80 ms Takt, 2400 ms Nachladen, kein Projektil
 * - Brand: 4 HP/s ueber 3 s (12 x 1 HP), im Wasser sofort geloescht
 * - Material: Holzwand doppelt, Metall normal, Festungsstein immun
 *
 * Aufruf: pnpm test:flame
 */

import {
  BURN_DPS,
  BURN_DURATION_MS,
  BURN_TICK_MS,
  FLAME_RANGE,
  burnTickDamage,
  flameStructureDamage,
  isFireImmune,
  isInFlameCone,
} from '../shared/weapons/FlamethrowerConfig.ts';
import { WEAPONS } from '../shared/weapons/WeaponTypes.ts';
import { FlamethrowerWeapon } from '../server/src/weapons/FlamethrowerWeapon.ts';
import { BurnSystem } from '../server/src/systems/BurnSystem.ts';
import type { GameRoom } from '../server/src/rooms/GameRoom.ts';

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

// --- Waffenwerte ---------------------------------------------------------

const stats = WEAPONS.flamethrower;
check('Reichweite 8,5 m', FLAME_RANGE === 8.5, FLAME_RANGE);
check('Schaden 11', stats.damage === 11, stats.damage);
check('Takt 80 ms', stats.fireRateMs === 80, stats.fireRateMs);
check('Tank 100', stats.magazineSize === 100, stats.magazineSize);
check('Nachladen 2400 ms', stats.reloadTimeMs === 2400, stats.reloadTimeMs);
check('Dauerfeuer', stats.automatic === true);
check('kein Nahkampf-Flag', stats.melee === false);

const weapon = new FlamethrowerWeapon();
check('Zustellung ist Kegel', weapon.delivery === 'cone', weapon.delivery);
check('voller Tank', weapon.ammo === 100, weapon.ammo);

let spawned = 0;
const fired = weapon.tryFire(1000, {
  origin: { x: 0, y: 1, z: 0 },
  direction: { x: 0, y: 0, z: -1 },
  ownerId: 'p1',
  color: 0xffffff,
  weaponId: 'flamethrower',
  spawn: () => {
    spawned += 1;
  },
});
check('ein Stoss faellt', fired === true);
check('Tank sinkt auf 99', weapon.ammo === 99, weapon.ammo);
check('kein Projektil erzeugt', spawned === 0, spawned);

// 80-ms-Takt: direkt danach kein zweiter Stoss
const tooEarly = weapon.tryFire(1050, {
  origin: { x: 0, y: 1, z: 0 },
  direction: { x: 0, y: 0, z: -1 },
  ownerId: 'p1',
  color: 0xffffff,
  weaponId: 'flamethrower',
  spawn: () => undefined,
});
check('Takt blockt den zweiten Stoss', tooEarly === false);

// --- Kegel ---------------------------------------------------------------

const origin = { x: 0, y: 1, z: 0 };
const forward = { x: 0, y: 0, z: -1 };

check('3 m voraus im Kegel', isInFlameCone(origin, forward, { x: 0, y: 1, z: -3 }));
check('8 m voraus im Kegel', isInFlameCone(origin, forward, { x: 0, y: 1, z: -8 }));
check('8,6 m ist zu weit', !isInFlameCone(origin, forward, { x: 0, y: 1, z: -8.6 }));
check('hinter dem Schuetzen kein Treffer', !isInFlameCone(origin, forward, { x: 0, y: 1, z: 3 }));
check(
  '45 Grad neben der Achse ist ausserhalb',
  !isInFlameCone(origin, forward, { x: 3, y: 1, z: -3 })
);
check(
  '10 Grad neben der Achse trifft',
  isInFlameCone(origin, forward, { x: 0.53, y: 1, z: -3 })
);
check('ohne Richtung kein Treffer', !isInFlameCone(origin, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: -2 }));

// --- Brand ueber Zeit ----------------------------------------------------

check('Brand-Tick ist 1 HP', close(burnTickDamage(), 1), burnTickDamage());
check('4 HP/s', BURN_DPS === 4);
check('Tick 250 ms', BURN_TICK_MS === 250);
check('Dauer 3000 ms', BURN_DURATION_MS === 3000);

function makeBurnRig(): {
  burn: BurnSystem;
  player: {
    id: string;
    alive: boolean;
    y: number;
    hp: number;
    burningUntil: number;
    burnedBy: string;
  };
  ticks: number[];
} {
  const player = {
    id: 'victim',
    alive: true,
    y: 1,
    hp: 100,
    burningUntil: 0,
    burnedBy: '',
  };
  const ticks: number[] = [];
  const room = {
    state: { players: new Map([['victim', player]]) },
    damage: {
      applyDamage: (victim: { hp: number }, _by: string, amount: number) => {
        victim.hp = Math.max(0, victim.hp - amount);
        ticks.push(amount);
      },
    },
  } as unknown as GameRoom;

  return { burn: new BurnSystem(room), player, ticks };
}

const rig = makeBurnRig();
rig.player.burningUntil = 3000;
rig.player.burnedBy = 'shooter';
rig.burn.arm('victim', 0);

for (let now = 0; now <= 3100; now += 250) rig.burn.update(now);

check('12 Brand-Ticks in 3 s', rig.ticks.length === 12, rig.ticks.length);
check('12 HP Schaden', rig.player.hp === 88, rig.player.hp);
check('Brand ist danach aus', rig.player.burningUntil === 0);

// Wasser: y <= 0 loescht sofort, ohne weiteren Tick
const wet = makeBurnRig();
wet.player.burningUntil = 3000;
wet.player.burnedBy = 'shooter';
wet.burn.arm('victim', 0);
wet.burn.update(250);
wet.player.y = 0;
wet.burn.update(500);
check('Wasser loescht den Brand', wet.player.burningUntil === 0 && wet.player.burnedBy === '');
check('kein Tick im Wasser', wet.ticks.length === 1, wet.ticks.length);

// --- Material ------------------------------------------------------------

check('Holz nimmt doppelten Feuerschaden', flameStructureDamage(11, 'wood') === 22);
check('Metall nimmt normalen Feuerschaden', flameStructureDamage(11, 'metal') === 11);
check('Festungsstein ist immun', flameStructureDamage(11, 'stone') === 0);
check('Stein ist feuerfest', isFireImmune('stone'));
check('Holz ist nicht feuerfest', !isFireImmune('wood'));
check('unbekanntes Material wie Metall', flameStructureDamage(11, 'unbekannt') === 11);

// --- Ergebnis ------------------------------------------------------------

if (failures.length > 0) {
  console.error(`\n${failures.length} Pruefung(en) fehlgeschlagen:`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}

console.log('\nFlamethrower: alle Pruefungen grun.');
