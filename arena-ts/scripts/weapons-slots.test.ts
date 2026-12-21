/**
 * Prueft das Waffen-Slotsystem und die Waffenverteilung ohne Server:
 *
 * - fuenf Slots (Slot 1 Spitzhacke), doppelte Waffen in zwei Slots
 * - jede Waffe hat ihre eigene Munition
 * - volle Slots: nichts wird automatisch ersetzt
 * - hoechstens eine Waffe pro Lootkiste, keine Waffe an einer Waffen-Truhe
 * - feste Waffen-Spawns halten Abstand zueinander
 *
 * Start-Loadout (nur Spitzhacke), das 3-Waffen-Limit und das Ablegen per [G]
 * stehen in `pnpm test:loadout`.
 *
 * Aufruf: pnpm test:slots
 */

import { LOOT, WEAPON_UNLOCK_BITS } from '../shared/loot/LootTypes.ts';
import { generateArenaMap } from '../shared/map/MapGenerator.ts';
import { GameState } from '../shared/schema/GameState.ts';
import { TerrainGenerator } from '../shared/terrain/TerrainGenerator.ts';
import { generateOpenWorld } from '../shared/world/WorldGenerator.ts';
import { WEAPON_SLOT_COUNT } from '../shared/weapons/WeaponTypes.ts';
import { LootManager } from '../server/src/loot/LootManager.ts';
import type { FireContext } from '../server/src/weapons/BaseWeapon.ts';
import { WeaponInventory } from '../server/src/weapons/WeaponInventory.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

function context(): Omit<FireContext, 'weaponId'> {
  return {
    origin: { x: 0, y: 1.15, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    ownerId: 'test',
    color: 0,
    spawn: () => {},
  };
}

/** Abstand, den sich feste Waffen-Spawns gegoennt werden. */
function spacingFor(halfSize: number): number {
  return Math.max(LOOT.weaponSourceSpacing, halfSize * 0.12);
}

// --- Slots ---------------------------------------------------------------
console.log('-- Slots --');
{
  check('fuenf Waffen-Slots', WEAPON_SLOT_COUNT === 5, String(WEAPON_SLOT_COUNT));

  const inventory = new WeaponInventory();
  const start = inventory.slotIds();
  check('Start: nur die Spitzhacke', start[0] === 'pickaxe' && start[1] === null, start.join(','));
  check('Start: vier Slots bleiben frei', inventory.freeSlots() === 4, String(inventory.freeSlots()));
  check('Start: Spitzhacke in der Hand', inventory.activeSlot === 0 && inventory.currentId === 'pickaxe');

  const first = inventory.pickup('sniper', 0);
  check('Waffe landet im ersten freien Slot', first.ok && first.slot === 1, JSON.stringify(first));
  check('Aufgenommen heisst: in der Hand', inventory.activeSlot === 1);

  // Dieselbe Waffe ein zweites Mal: eigener Slot, eigene Munition
  const second = inventory.pickup('sniper', 0);
  check('dieselbe Waffe nochmal bekommt einen zweiten Slot', second.ok && second.slot === 2, JSON.stringify(second));
  check(
    'Sniper steht zweimal in den Slots',
    inventory.slotIds().filter((id) => id === 'sniper').length === 2,
    inventory.slotIds().join(',')
  );

  // Munition ist pro Slot getrennt
  const ctx = context();
  inventory.switchToSlot(1, 0);
  for (let shot = 0; shot < 2; shot += 1) {
    inventory.tryFire(shot * 2000, ctx);
    inventory.update(shot * 2000);
  }
  const firstAmmo = inventory.ammo;
  inventory.switchToSlot(2, 5000);
  const secondAmmo = inventory.ammo;
  check(
    'zweite Sniper hat noch volle Munition',
    firstAmmo < secondAmmo && secondAmmo === 5,
    `${firstAmmo} / ${secondAmmo}`
  );

  // Dritter und vierter Slot: danach ist das Inventar voll
  const third = inventory.pickup('rocket', 5500);
  check('dritte Waffe landet in Slot 4', third.ok && third.slot === 3, JSON.stringify(third));
  const fourth = inventory.pickup('minigun', 5600);
  check('vierte Waffe belegt den letzten freien Slot', fourth.ok && fourth.slot === 4, JSON.stringify(fourth));
  check('damit sind alle Slots belegt', inventory.isFull() && inventory.freeSlots() === 0);

  // Volle Slots: nichts wird automatisch ersetzt
  const refused = inventory.pickup('rocket', 6000);
  check('volle Slots lehnen die Rakete ab', !refused.ok && refused.reason === 'voll', JSON.stringify(refused));
  check('nichts wurde ersetzt', inventory.slotIds().filter((id) => id === 'rocket').length === 1);

  // Test-/Bot-Loadout darf ersetzen
  check('replaceSlot legt die Rakete in Slot 1', inventory.replaceSlot(1, 'rocket', 7000));
  check('Rakete ist aktiv', inventory.currentId === 'rocket' && inventory.activeSlot === 1);

  // Maske folgt den getragenen Waffen
  const mask = inventory.mask;
  check(
    'Maske nennt genau die getragenen Waffen',
    (mask & WEAPON_UNLOCK_BITS.rocket) !== 0 &&
      (mask & WEAPON_UNLOCK_BITS.sniper) !== 0 &&
      (mask & WEAPON_UNLOCK_BITS.blaster) === 0,
    String(mask)
  );

  // Mausrad laeuft nur ueber belegte Slots
  inventory.switchToSlot(1, 8000);
  inventory.cycleSlot(1, 8100);
  check('Mausrad landet auf dem naechsten belegten Slot', inventory.slotId(inventory.activeSlot) === 'sniper');
  inventory.cycleSlot(-1, 8200);
  check('rueckwaerts zurueck auf die Rakete', inventory.currentId === 'rocket');

  // Loadout zuruecksetzen (Respawn)
  inventory.reset();
  check(
    'Reset: nur die Spitzhacke, alle Waffen-Slots leer',
    inventory.slotIds().join(',') === 'pickaxe,,,,',
    inventory.slotIds().join(',')
  );
  check('Reset: Spitzhacke in der Hand', inventory.activeSlot === 0);
}

// --- Waffenverteilung auf der Karte --------------------------------------
console.log('');
console.log('-- Karte --');

function checkSpacing(label: string, map: ReturnType<typeof generateArenaMap> | ReturnType<typeof generateOpenWorld>['map']): void {
  const spacing = spacingFor(map.halfSize);
  let minDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < map.lootSpawns.length; i += 1) {
    for (let j = i + 1; j < map.lootSpawns.length; j += 1) {
      const a = map.lootSpawns[i]!;
      const b = map.lootSpawns[j]!;
      minDistance = Math.min(minDistance, Math.hypot(a.x - b.x, a.z - b.z));
    }
  }

  check(
    `${label}: Waffen-Anker halten ${spacing.toFixed(0)} m Abstand`,
    map.lootSpawns.length < 2 || minDistance >= spacing,
    `${map.lootSpawns.length} Anker, naechster ${minDistance.toFixed(1)} m`
  );
}

const toolMap = generateArenaMap(20261220);
checkSpacing('Werkzeugkarte', toolMap);

const openWorld = generateOpenWorld(20261220);
checkSpacing('offene Welt', openWorld.map);
check(
  'offene Welt behaelt Waffen-Spawns',
  openWorld.map.lootSpawns.length >= 3,
  `${openWorld.map.lootSpawns.length}`
);

// --- Truhen: hoechstens eine Waffe ---------------------------------------
console.log('');
console.log('-- Truhen (offene Welt) --');
{
  const world = generateOpenWorld(20261220);
  const map = world.map;
  const state = new GameState();
  const loot = new LootManager(state, map, world.terrain);

  const weaponCount = () => {
    let count = 0;
    state.loot.forEach((item) => {
      if (item.kind === 'weapon') count += 1;
    });
    return count;
  };

  check('keine festen Waffen-Spawns mehr', weaponCount() === 0, `${weaponCount()} Waffen zum Start`);

  let chestsChecked = 0;
  let chestsWithWeapon = 0;
  let maxPerChest = 0;

  for (const chest of map.chests) {
    const before = weaponCount();
    const opened = loot.openChestById(chest.id, 5000 + chestsChecked * 10);
    if (!opened) {
      console.log(`[Hinweis] Truhe ${chest.id} liess sich nicht oeffnen`);
      continue;
    }
    chestsChecked += 1;

    const gained = weaponCount() - before;
    maxPerChest = Math.max(maxPerChest, gained);
    if (gained > 0) chestsWithWeapon += 1;
  }

  check('jede Truhe gibt hoechstens eine Waffe', maxPerChest <= 1, `max ${maxPerChest}`);
  check(
    'jede Truhe gibt eine zufaellige Waffe',
    chestsWithWeapon === chestsChecked,
    `${chestsWithWeapon} von ${chestsChecked}`
  );

  // Keine zwei Waffen dicht beieinander (alle Truhen-Drops)
  const weapons = [...state.loot.values()].filter((item) => item.kind === 'weapon');
  let tooClose = 0;
  for (let i = 0; i < weapons.length; i += 1) {
    for (let j = i + 1; j < weapons.length; j += 1) {
      const a = weapons[i]!;
      const b = weapons[j]!;
      if (Math.hypot(a.x - b.x, a.z - b.z) < LOOT.weaponItemSpacing) tooClose += 1;
    }
  }
  check(
    `keine zwei Waffen naeher als ${LOOT.weaponItemSpacing} m`,
    tooClose === 0,
    `${tooClose} Paare bei ${weapons.length} Waffen`
  );
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}

console.log('Waffen-Slots und Verteilung sind sauber.');
