#!/usr/bin/env node
/**
 * Prueft das neue Loadout-System und das Maschinengewehr ohne Server:
 *
 * - Spawn und Respawn starten mit **nur der Spitzhacke** (Slot 1)
 * - vier freie Slots: aufsammeln bis zum Limit, die fuenfte Waffe bleibt liegen
 * - Ablegen per [G]: die Waffe faellt mit ihrer Munition vor den Spieler
 * - [E] mit vollen Slots tauscht die Waffe in der Hand gegen die am Boden
 * - Werte des Maschinengewehrs (lmg): 15 Schaden, 145 ms, 50 Schuss,
 *   2600 ms Nachladen, zoomFov 52, moveSpeed 0.94, sofort feuerbereit
 *
 * Aufruf: pnpm test:loadout
 */

import {
  CHEST_WEAPON_WEIGHTS,
  CHEST_WEAPONS,
  LOOT,
  STARTER_WEAPON_MASK,
  WEAPON_UNLOCK_BITS,
  rollChestWeapon,
} from '../shared/loot/LootTypes.ts';
import { generateArenaMap } from '../shared/map/MapGenerator.ts';
import { GameState, Player } from '../shared/schema/GameState.ts';
import { TerrainGenerator } from '../shared/terrain/TerrainGenerator.ts';
import { generateOpenWorld } from '../shared/world/WorldGenerator.ts';
import {
  CARRY_WEAPONS,
  WEAPONS,
  WEAPON_SLOT_COUNT,
} from '../shared/weapons/WeaponTypes.ts';
import { WeaponLoot } from '../server/src/loot/BaseLootItem.ts';
import { LootManager } from '../server/src/loot/LootManager.ts';
import type { FireContext } from '../server/src/weapons/BaseWeapon.ts';
import type { WeaponInventory } from '../server/src/weapons/WeaponInventory.ts';
import { LmgWeapon } from '../server/src/weapons/LmgWeapon.ts';
import { WeaponInventory as Inventory } from '../server/src/weapons/WeaponInventory.ts';

const failures: string[] = [];

function check(label: string, condition: boolean, extra?: unknown): void {
  console.log(`[${condition ? 'OK  ' : 'FAIL'}] ${label}${extra === undefined ? '' : ` -> ${extra}`}`);
  if (!condition) failures.push(label);
}

let spawnCount = 0;

function context(): Omit<FireContext, 'weaponId'> {
  return {
    origin: { x: 0, y: 1.15, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    ownerId: 'test',
    color: 0,
    spawn: () => {
      spawnCount += 1;
    },
  };
}

/** Ein Spieler fuer den LootManager (Schema-Klasse ohne Netzwerk). */
function makePlayer(id = 'p1'): Player {
  const player = new Player();
  player.id = id;
  player.name = 'Pruefer';
  player.alive = true;
  player.x = 0;
  player.y = 0;
  player.z = 0;
  player.ry = 0;
  return player;
}

/** LootManager auf der Werkzeugkarte plus ein Spieler mit Inventar. */
function lootWorld(): {
  state: GameState;
  loot: LootManager;
  player: Player;
  inventory: WeaponInventory;
  inventories: Map<string, WeaponInventory>;
} {
  const map = generateArenaMap(20261220);
  const state = new GameState();
  const loot = new LootManager(state, map, TerrainGenerator.fromMap(map));
  const player = makePlayer();
  const inventory = new Inventory();
  const inventories = new Map<string, WeaponInventory>([[player.id, inventory]]);
  return { state, loot, player, inventory, inventories };
}

// --- Start: nur die Spitzhacke -------------------------------------------
console.log('-- Start-Loadout --');
{
  check('fuenf Slots (Spitzhacke + 4 Waffen)', WEAPON_SLOT_COUNT === 5, String(WEAPON_SLOT_COUNT));
  check(
    'Starter-Maske ist nur die Spitzhacke',
    STARTER_WEAPON_MASK === WEAPON_UNLOCK_BITS.pickaxe,
    String(STARTER_WEAPON_MASK)
  );

  const inventory = new Inventory();
  check('Spawn: nur Slot 1 belegt', inventory.slotIds().join(',') === 'pickaxe,,,,', inventory.slotIds().join(','));
  check('Spawn: Spitzhacke in der Hand', inventory.currentId === 'pickaxe' && inventory.activeSlot === 0);
  check('Spawn: vier freie Slots', inventory.freeSlots() === 4, String(inventory.freeSlots()));
  check('Spawn: Maske ohne Schusswaffe', inventory.mask === WEAPON_UNLOCK_BITS.pickaxe, String(inventory.mask));
  check(
    'jede Schusswaffe ist ohne Startgeschenk beschaffbar',
    CARRY_WEAPONS.every(
      (id) =>
        CHEST_WEAPONS.includes(id) ||
        generateOpenWorld(20261220).map.lootSpawns.some((spot) => spot.weaponId === id)
    ),
    CARRY_WEAPONS.filter(
      (id) =>
        !CHEST_WEAPONS.includes(id) &&
        !generateOpenWorld(20261220).map.lootSpawns.some((spot) => spot.weaponId === id)
    ).join(',') || 'alle aus Truhen oder Spawns'
  );

  // Eine abgelegte Pistole aufheben und danach Respawn
  inventory.pickup('pistol', 0);
  check('Pistole aufgenommen', inventory.has('pistol') && inventory.activeSlot === 1);
  inventory.reset();
  check(
    'Respawn: wieder nur die Spitzhacke',
    inventory.slotIds().join(',') === 'pickaxe,,,,' && inventory.currentId === 'pickaxe',
    inventory.slotIds().join(',')
  );
}

// --- Aufsammeln bis zum Limit -------------------------------------------
console.log('');
console.log('-- Aufsammeln bis zum 4-Waffen-Limit --');
{
  const inventory = new Inventory();
  const first = inventory.pickup('pistol', 0);
  const second = inventory.pickup('shotgun', 0);
  const third = inventory.pickup('lmg', 0);
  const fourth = inventory.pickup('sniper', 0);

  check(
    'vier Waffen landen in Slot 2 bis 5',
    first.slot === 1 && second.slot === 2 && third.slot === 3 && fourth.slot === 4,
    `${first.slot}/${second.slot}/${third.slot}/${fourth.slot}`
  );
  check('danach ist das Inventar voll', inventory.isFull() && inventory.freeSlots() === 0);
  check(
    'die fuenfte Waffe wird abgelehnt',
    inventory.pickup('rocket', 0).reason === 'voll',
    JSON.stringify(inventory.pickup('rocket', 0))
  );
  check('nichts wurde dabei ersetzt', !inventory.has('rocket'));
  check(
    'vier Schusswaffen plus Spitzhacke belegen alle fuenf Slots',
    inventory.slotIds().join(',') === 'pickaxe,pistol,shotgun,lmg,sniper',
    inventory.slotIds().join(',')
  );
}

// --- Ablegen per [G] -----------------------------------------------------
console.log('');
console.log('-- Ablegen per [G] --');
{
  const inventory = new Inventory();
  const ctx = context();

  // Die Spitzhacke ist ablegbar: danach ist die Hand leer und Slot 1 frei
  const pickaxe = inventory.dropActive(0);
  check('die Spitzhacke laesst sich ablegen', pickaxe?.id === 'pickaxe', JSON.stringify(pickaxe));
  check('danach ist Slot 1 leer', inventory.slotId(0) === null);
  check('ohne Waffe gibt es nichts mehr abzulegen', inventory.dropActive(0) === null);
  check('leere Hand schiesst nicht', inventory.tryFire(0, ctx) === false);

  // Spitzhacke wieder aufheben (sie ist normale Beute) - danach wie gewohnt weiter
  const pickaxeBack = inventory.pickup('pickaxe', 0);
  check(
    'die Spitzhacke laesst sich wieder aufheben',
    pickaxeBack.ok && pickaxeBack.slot === 0,
    JSON.stringify(pickaxeBack)
  );

  inventory.pickup('lmg', 0);
  // Drei Schuesse verbrauchen drei Patronen aus dem 50er-Gurt
  for (let shot = 0; shot < 3; shot += 1) inventory.tryFire(shot * 200, ctx);
  inventory.update(600);

  const dropped = inventory.dropActive(700);
  check('Ablegen gibt Art und Munition zurueck', dropped !== null, JSON.stringify(dropped));
  check('abgelegte Waffe ist das MG', dropped?.id === 'lmg', dropped?.id);
  check('Magazin traegt den Rest mit', dropped?.ammo === 47, String(dropped?.ammo));
  check('Reserve traegt ihren Rest mit', dropped?.reserve === WEAPONS.lmg.reserveAmmo, String(dropped?.reserve));
  check('Slot ist danach leer', inventory.slotId(1) === null);
  check('die Hand nimmt die Spitzhacke', inventory.currentId === 'pickaxe' && inventory.activeSlot === 0);
  check('Maske faellt auf die Spitzhacke zurueck', inventory.mask === WEAPON_UNLOCK_BITS.pickaxe, String(inventory.mask));

  // Die abgelegte Waffe kommt mit genau dieser Munition zurueck
  const back = inventory.pickup('lmg', 800, dropped!.ammo, dropped!.reserve);
  check('aufheben legt sie in den freien Slot', back.ok && back.slot === 1, JSON.stringify(back));
  check('Magazin ist wieder bei 47', inventory.ammo === 47, String(inventory.ammo));
}

// --- LootManager: Drop vor dem Spieler und Tausch per [E] ---------------
console.log('');
console.log('-- Loot in der Welt --');
{
  const { loot, player, inventory, inventories, state } = lootWorld();

  // Blick nach Norden (yaw 0 = -Z): das Loot muss vor dem Spieler liegen
  player.x = 4;
  player.z = 6;
  player.ry = 0;

  const dropped = inventory.pickup('shotgun', 0);
  check('Testwaffe liegt im Inventar', dropped.ok);
  const active = inventory.dropActive(100);
  check('Inventar kennt die abgelegte Waffe', active?.id === 'shotgun');

  const item = loot.dropWeapon({ x: player.x, y: player.y, z: player.z, ry: player.ry }, active!, 100);
  check('Item liegt vor dem Spieler', item.z < player.z - 1 && Math.abs(item.x - player.x) < 0.01, `${item.x}/${item.z}`);
  check(
    'Abstand stimmt mit LOOT.weaponDropDistance',
    Math.abs(player.z - item.z - LOOT.weaponDropDistance) < 0.01,
    String(player.z - item.z)
  );
  check('Drop steht im Schema', state.loot.has(item.id));
  check('Schema traegt die Munition', state.loot.get(item.id)?.amount === WEAPONS.shotgun.magazineSize,
    String(state.loot.get(item.id)?.amount));
  check('Drop ist kurz gesperrt', item.armedAt === 100 + 900, String(item.armedAt));

  // Voller Spieler: die Waffe bleibt liegen, [E] tauscht sie
  inventory.reset();
  inventory.pickup('pistol', 200);
  inventory.pickup('lmg', 200);
  inventory.pickup('sniper', 200);
  inventory.pickup('minigun', 200);
  check('Inventar ist voll', inventory.isFull());

  // Spieler steht direkt neben dem Drop
  player.x = item.x;
  player.z = item.z;

  let notice = '';
  loot.update(300, [player], inventories, () => {});
  check('volle Slots: Auto-Aufheben passiert nicht', state.loot.has(item.id), 'Item liegt noch');
  void notice;

  // Abgeleitete Aktion: Tausch per E
  inventory.switchTo('sniper', 400);
  const swapped = loot.swapNearestWeapon(player, inventory, 500);
  check('Tausch nimmt die Bodenwaffe', swapped === 'shotgun', String(swapped));
  check('die Schrotflinte ist in der Hand', inventory.currentId === 'shotgun');
  check('das Sniper liegt jetzt am Boden', !inventory.has('sniper'));
  const sniperLoot = [...state.loot.values()].find(
    (entry) => entry.kind === 'weapon' && entry.weaponId === 'sniper'
  );
  check('der Tausch hinterlaesst ein Sniper-Loot', Boolean(sniperLoot), sniperLoot?.weaponId);
  check('Inventar bleibt voll (4 Waffen)', inventory.isFull());

  // Frisch getauschte Waffe nicht sofort wieder aufheben
  const sniperOnGround = [...state.loot.values()].some(
    (entry) => entry.kind === 'weapon' && entry.weaponId === 'sniper'
  );
  check('getauschte Waffe liegt am Boden', sniperOnGround);
  loot.update(600, [player], inventories, () => {});
  check('sie wird nicht im selben Tick zurueckgenommen', inventory.currentId === 'shotgun', inventory.currentId);
}

// --- Werte des Maschinengewehrs -----------------------------------------
console.log('');
console.log('-- Maschinengewehr (lmg) --');
{
  const lmg = WEAPONS.lmg;
  check('Schaden 15', lmg.damage === 15, String(lmg.damage));
  check('Feuerrate 145 ms', lmg.fireRateMs === 145, String(lmg.fireRateMs));
  check('Magazin 50 Schuss', lmg.magazineSize === 50, String(lmg.magazineSize));
  check('Nachladen 2600 ms', lmg.reloadTimeMs === 2600, String(lmg.reloadTimeMs));
  check('leichter Zoom mit FOV 52', lmg.zoomFov === 52, String(lmg.zoomFov));
  check('Lauftempo-Multiplikator 0,94', Math.abs(lmg.moveSpeedMultiplier - 0.94) < 1e-9, String(lmg.moveSpeedMultiplier));
  check('kein Anlauf (sofort feuerbereit)', lmg.spinUpMs === 0, String(lmg.spinUpMs));
  check('Dauerfeuer', lmg.automatic === true);
  check('kein Nahkampf, kein Explosivschuss', !lmg.melee && lmg.explosionRadius === 0);

  // Sofort der erste Schuss, dann im 145-ms-Takt
  spawnCount = 0;
  const weapon = new LmgWeapon();
  const ctx = context();
  check('erster Schuss faellt sofort', weapon.tryFire(0, ctx) === true, weapon.lastFireResult);
  check('zweiter Schuss bei 100 ms noch nicht', weapon.tryFire(100, ctx) === false, weapon.lastFireResult);
  check('bei 145 ms feuert es wieder', weapon.tryFire(145, ctx) === true, weapon.lastFireResult);
  check('zwei Schuesse, zwei Projektile', spawnCount === 2, String(spawnCount));
  check('Munition zaehlt herunter', weapon.ammo === 48, String(weapon.ammo));

  // 50 Schuss, dann laeuft das Nachladen
  let now = 200;
  let guard = 0;
  while (weapon.ammo > 0 && guard < 500) {
    weapon.tryFire(now, ctx);
    now += 145;
    guard += 1;
  }
  check('Magazin ist nach 50 Schuss leer', weapon.ammo === 0, String(weapon.ammo));
  check('danach laedt es nach', weapon.isReloading === true, String(weapon.isReloading));
  const reloadEndsAt = weapon.reloadFinishedAt;
  weapon.update(reloadEndsAt - 1);
  check('1 ms vor Ablauf noch nicht fertig', weapon.isReloading === true);
  weapon.update(reloadEndsAt);
  check('am Ende der 2,6 s wieder voll', weapon.ammo === 50 && !weapon.isReloading, `${weapon.ammo}`);
}

// --- Truhen-Waffen: gewichteter Zufall -----------------------------------
console.log('');
console.log('-- Truhen-Waffen --');
{
  check(
    'alle Truhen-Waffen haben ein Gewicht > 0',
    CHEST_WEAPONS.every((id) => CHEST_WEAPON_WEIGHTS[id] > 0),
    CHEST_WEAPONS.map((id) => `${id}:${CHEST_WEAPON_WEIGHTS[id]}`).join(', ')
  );
  check('Random 0 trifft die erste Waffe', rollChestWeapon(() => 0) === CHEST_WEAPONS[0], rollChestWeapon(() => 0));
  check(
    'Random fast 1 trifft die letzte Waffe',
    rollChestWeapon(() => 0.999999) === CHEST_WEAPONS[CHEST_WEAPONS.length - 1],
    rollChestWeapon(() => 0.999999)
  );

  // Fester Zufallsgenerator: ueber viele Zuege muessen alle Waffen vorkommen.
  let seed = 123456789;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const rolled = new Set<string>();
  for (let index = 0; index < 500; index += 1) rolled.add(rollChestWeapon(random));

  check(
    'alle Truhen-Waffen sind erreichbar',
    CHEST_WEAPONS.every((id) => rolled.has(id)),
    `${rolled.size} von ${CHEST_WEAPONS.length}`
  );
}

console.log('');
if (failures.length > 0) {
  console.log(`FEHLGESCHLAGEN (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}

console.log('Start-Loadout, 4-Waffen-Limit, [G]-Drop und das MG sind sauber.');
