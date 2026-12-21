#!/usr/bin/env node
/**
 * Prueft das Munitionssystem deterministisch:
 * - Magazin + Reserve, Nachladen nur mit Reserve
 * - Trockenklick und Auto-Fallback (andere Waffe oder Spitzhacke)
 * - Spitzhacken-Werte (unendlich, 35/60 Schaden, 2,6 m)
 * - kleines Munitionspaket nach einer Elimination
 *
 * Aufruf: pnpm test:ammo
 */

import { KILL_AMMO_DROP } from '../shared/loot/LootTypes.ts';
import { generateArenaMap } from '../shared/map/MapGenerator.ts';
import { GameState } from '../shared/schema/GameState.ts';
import { TerrainGenerator } from '../shared/terrain/TerrainGenerator.ts';
import { WEAPONS, WEAPON_ORDER } from '../shared/weapons/WeaponTypes.ts';
import { LootManager } from '../server/src/loot/LootManager.ts';
import type { FireContext } from '../server/src/weapons/BaseWeapon.ts';
import { WeaponInventory } from '../server/src/weapons/WeaponInventory.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function context(onSpawn?: () => void): Omit<FireContext, 'weaponId'> {
  return {
    origin: { x: 0, y: 1.15, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    ownerId: 'test',
    color: 0,
    spawn: () => onSpawn?.(),
  };
}

// --- Spitzhacke ---------------------------------------------------------
{
  const pickaxe = WEAPONS.pickaxe;
  check('Spitzhacke ist Slot 1', WEAPON_ORDER[0] === 'pickaxe', WEAPON_ORDER[0]);
  check('Spitzhacke ist Nahkampf mit 2,6 m', pickaxe.melee && pickaxe.meleeRange === 2.6);
  check('Spitzhacke macht 35 Spielerschaden', pickaxe.damage === 35, String(pickaxe.damage));
  check('Spitzhacke macht 60 Strukturschaden', pickaxe.structureDamage === 60, String(pickaxe.structureDamage));
  check('Spitzhacke hat unendlich Munition', pickaxe.infiniteAmmo === true);

  const inventory = new WeaponInventory();
  let swings = 0;
  let now = 0;
  for (let index = 0; index < 10; index += 1) {
    if (inventory.tryFire(now, context())) swings += 1;
    now += 500;
  }

  check('Spitzhacke schwingt ohne Munition', swings === 10, String(swings));
  check('Spitzhacke behaelt unendlich', inventory.ammo === 1 && inventory.reserve === 0);
  check('Spitzhacke laesst sich nicht nachladen', inventory.reload(now) === false);
}

// --- Magazin und Reserve -------------------------------------------------
{
  const inventory = new WeaponInventory();
  // Start ist nur die Spitzhacke - fuer den Munitionstest Pistole dazu
  inventory.setLoadout(['pistol', 'shotgun']);
  inventory.switchTo('pistol', 0);
  const ctx = context();

  // Zehn Schuss: zwei bleiben im Magazin, Reserve unangetastet.
  let now = 0;
  for (let index = 0; index < 10; index += 1) {
    inventory.tryFire(now, ctx);
    now += 300;
  }
  check('Magazin nach zehn Schuss', inventory.ammo === 2, String(inventory.ammo));
  check('Reserve bleibt beim Schiessen voll', inventory.reserve === 60, String(inventory.reserve));

  check('Nachladen startet mit Reserve', inventory.reload(now) === true);
  inventory.update(now + 1500);
  check('Magazin nach dem Nachladen voll', inventory.ammo === 12, String(inventory.ammo));
  check('Reserve wurde verbraucht', inventory.reserve === 50, String(inventory.reserve));
}

// --- Leere Waffe, Trockenklick und Fallback -----------------------------
{
  const inventory = new WeaponInventory();
  // Nur die Pistole im Gepaeck: dann bleibt als Fallback die Spitzhacke
  inventory.setLoadout(['pistol']);
  inventory.switchTo('pistol', 0);
  const ctx = context();

  let now = 0;
  let guard = 0;
  while (inventory.hasAmmo('pistol') && guard < 400) {
    inventory.update(now);
    inventory.tryFire(now, ctx);
    now += 300;
    guard += 1;
  }

  check('Magazin und Reserve irgendwann leer', inventory.ammo === 0 && inventory.reserve === 0,
    `${inventory.ammo}/${inventory.reserve}`);

  const fired = inventory.tryFire(now, ctx);
  check('leere Waffe schiesst nicht', fired === false);
  check('Ergebnis ist ein Trockenklick', inventory.lastFireResult === 'dry', inventory.lastFireResult);
  check('Dry-Fire-Event wird genau einmal gemeldet', inventory.consumeDryFire() === true);
  check('kein zweites Dry-Fire ohne neuen Versuch', inventory.consumeDryFire() === false);
  check('Nachladen ohne Reserve wird verhindert', inventory.reload(now) === false);

  const fallback = inventory.fallbackSlot();
  check('Fallback mit leerer Pistole ist die Spitzhacke',
    fallback === 0 && inventory.slotId(0) === 'pickaxe',
    `Slot ${fallback}`);

  const starter = new WeaponInventory();
  starter.setLoadout(['pistol', 'shotgun']);
  starter.switchTo('pistol', 0);
  const starterFallback = starter.fallbackSlot();
  check('Fallback nimmt zuerst eine geladene Schusswaffe',
    starter.slotId(starterFallback) === 'shotgun',
    `${starter.slotId(starterFallback)} in Slot ${starterFallback}`);
}

// --- Munitions-Drop nach einer Elimination ------------------------------
{
  const state = new GameState();
  const map = generateArenaMap(20261220);
  const terrain = TerrainGenerator.fromMap(map);
  const loot = new LootManager(state, map, terrain);
  const before = state.loot.size;

  const drop = loot.dropKillAmmo(12, 3.5, -7, 5000);
  const schema = state.loot.get(drop.id);

  check('Kill legt genau ein Item ab', state.loot.size === before + 1, `${before} -> ${state.loot.size}`);
  check('Kill-Drop ist Munition', schema?.kind === 'ammo', schema?.kind);
  check('Kill-Drop traegt die kleine Menge',
    schema?.amount === KILL_AMMO_DROP.baseAmount, schema?.amount);
  check('Kill-Drop liegt am Sterbeort',
    schema?.x === 12 && schema?.z === -7 && Math.abs(drop.y - 3.75) < 0.01,
    `${drop.x}/${drop.y}/${drop.z}`);
  check('Kill-Drop ist kurz gesperrt und laeuft ab',
    drop.armedAt === 5000 + KILL_AMMO_DROP.armDelayMs &&
      drop.expiresAt === 5000 + KILL_AMMO_DROP.lifetimeMs);
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
} else {
  console.log('Alle Munitions-Pruefungen bestanden.');
}
