import type { GameState, Player } from '../schema/GameState.ts';
import { LootChestSchema as LootChestSchemaClass, LootItemSchema as LootItemSchemaClass } from '../schema/GameState.ts';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';
import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import {
  AMMO_CRATE,
  CHEST_WEAPONS,
  KILL_AMMO_DROP,
  LOOT,
  WEAPON_RARITY,
  type LootRarity,
} from '@arena/shared/loot/LootTypes';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';
import type { DroppedWeapon, WeaponInventory } from '../weapons/WeaponInventory.ts';

import {
  BaseLootItem,
  HealthLoot,
  ShieldLoot,
  WeaponLoot,
  type LootPickupContext,
} from './BaseLootItem.ts';
import { LootChest } from './LootChest.ts';
import { AmmoLoot, ammoCrateSites } from './AmmoLoot.ts';

/** Ein fester Loot-Platz (hochgelegen, kommt nach einer Weile wieder). */
interface FixedSpawn {
  x: number;
  y: number;
  z: number;
  weaponId: WeaponId;
  rarity: LootRarity;
  /** Zeitstempel, ab dem hier wieder etwas liegen darf */
  nextAt: number;
}

/** Ein fester Platz fuer eine Munitionskiste (kommt nach einer Weile wieder). */
interface AmmoSite {
  x: number;
  y: number;
  z: number;
  nextAt: number;
}

/**
 * LootManager - alle Items und Truhen der aktuellen Karte.
 *
 * Haelt die Server-Objekte, schreibt ihre Kopie ins Schema und prueft jeden
 * Tick, ob ein Spieler nah genug an einem Item steht. Feste Spawns auf hohen
 * Positionen kommen nach einer Weile zurueck, Truhen schliessen sich nach 35 s.
 *
 * Die Plaetze kommen aus der generierten Karte (`ArenaMap`); bei einem
 * Rundenwechsel baut `reset()` alles an den neuen Stellen neu auf.
 */
export class LootManager {
  private readonly items = new Map<string, BaseLootItem>();
  private readonly chests = new Map<string, LootChest>();
  private readonly fixedSpawns: FixedSpawn[] = [];
  private readonly ammoSites: AmmoSite[] = [];
  private terrain: TerrainGenerator | null = null;
  private nextId = 1;

  constructor(
    private readonly state: GameState,
    map: ArenaMap,
    terrain: TerrainGenerator | null = null
  ) {
    this.terrain = terrain;
    this.loadMap(map);
  }

  /** Neue Karte: alle Items und Truhen weg, dann an den neuen Plaetzen aufbauen. */
  public reset(map: ArenaMap, terrain: TerrainGenerator | null = null): void {
    for (const id of [...this.items.keys()]) this.remove(id);
    for (const id of [...this.chests.keys()]) {
      this.chests.delete(id);
      this.state.chests.delete(id);
    }

    this.fixedSpawns.length = 0;
    this.ammoSites.length = 0;
    this.terrain = terrain;
    this.loadMap(map);
  }

  private loadMap(map: ArenaMap): void {
    this.createChests(map);
    this.createFixedSpawns(map);
    this.createAmmoSites(map);
  }

  // --- Truhen -------------------------------------------------------------

  public getChest(id: string): LootChest | undefined {
    return this.chests.get(id);
  }

  /** Truhe in Reichweite oeffnen (E-Taste). Gibt true, wenn eine aufging. */
  public openNearbyChest(from: { x: number; y: number; z: number }, now: number): boolean {
    let nearest: LootChest | null = null;
    let nearestDistance: number = LOOT.chestInteractRadius;

    for (const chest of this.chests.values()) {
      if (chest.isOpened) continue;

      const distance = Math.hypot(chest.x - from.x, chest.y - from.y, chest.z - from.z);
      if (distance > nearestDistance) continue;

      nearest = chest;
      nearestDistance = distance;
    }

    if (!nearest) return false;
    return this.openChestById(nearest.id, now);
  }

  /** Truhe per ID oeffnen (z. B. nach einem Treffer). */
  public openChestById(id: string, now: number): boolean {
    const chest = this.chests.get(id);
    if (!chest) return false;
    if (!chest.open(now)) return false;

    this.syncChest(chest);
    this.dropChestLoot(chest, now);
    this.broadcastChest?.(chest);
    return true;
  }

  /** Treffer auf eine Truhe - bricht sie nach genug Schaden auf. */
  public damageChest(id: string, amount: number, now: number): boolean {
    const chest = this.chests.get(id);
    if (!chest) return false;
    if (!chest.damage(amount, now)) return false;

    this.syncChest(chest);
    this.dropChestLoot(chest, now);
    this.broadcastChest?.(chest);
    return true;
  }

  /** Optionaler Haken, damit der Raum ein "chest-opened" verschicken kann. */
  public onChestOpened(handler: (chest: { id: string; x: number; y: number; z: number }) => void): void {
    this.broadcastChest = handler;
  }

  private broadcastChest: ((chest: { id: string; x: number; y: number; z: number }) => void) | null = null;

  // --- Items --------------------------------------------------------------

  /** Item erzeugen und ins Schema schreiben. */
  public spawn(item: BaseLootItem): void {
    this.items.set(item.id, item);

    const schema = new LootItemSchemaClass();
    item.writeSchema(schema);
    this.state.loot.set(item.id, schema);
  }

  /** Munitionskiste an einer Stelle ablegen (Truhen-Beute). */
  public spawnAmmoCrate(x: number, y: number, z: number, now: number): AmmoLoot {
    const crate = new AmmoLoot(
      this.allocateId('ammo'),
      x,
      y,
      z,
      AMMO_CRATE.baseAmount,
      now + LOOT.itemLifetimeMs,
      now + 700
    );
    this.spawn(crate);
    return crate;
  }

  /**
   * Kleines Munitionspaket an einem Sterbeort ablegen.
   *
   * Bewusst weniger als eine feste Kiste (KILL_AMMO_DROP.baseAmount), damit
   * Kills Nachschub geben, aber kein Dauerfeuer finanzieren.
   */
  public dropKillAmmo(x: number, y: number, z: number, now: number): AmmoLoot {
    const drop = new AmmoLoot(
      this.allocateId('ammo-drop'),
      x,
      y + 0.25,
      z,
      KILL_AMMO_DROP.baseAmount,
      now + KILL_AMMO_DROP.lifetimeMs,
      now + KILL_AMMO_DROP.armDelayMs
    );
    this.spawn(drop);
    return drop;
  }

  public remove(id: string): void {
    this.items.delete(id);
    this.state.loot.delete(id);
  }

  /**
   * Waffe vor dem Spieler ablegen ([G]).
   *
   * Die Waffe behaelt ihren Munitionsstand (Magazin und Reserve); ein kurzer
   * `armedAt` verhindert, dass der Werfer sie im selben Tick wieder aufhebt.
   */
  public dropWeapon(
    from: { x: number; y: number; z: number; ry: number },
    dropped: DroppedWeapon,
    now: number
  ): WeaponLoot {
    // Blickrichtung: yaw 0 = -Z (Spielkonvention)
    const forwardX = -Math.sin(from.ry);
    const forwardZ = -Math.cos(from.ry);

    const loot = new WeaponLoot(
      this.allocateId('drop'),
      from.x + forwardX * LOOT.weaponDropDistance,
      from.y,
      from.z + forwardZ * LOOT.weaponDropDistance,
      WEAPON_RARITY[dropped.id],
      now + LOOT.itemLifetimeMs,
      dropped.id,
      now + 900,
      dropped.ammo,
      dropped.reserve
    );

    this.spawn(loot);
    return loot;
  }

  /**
   * Volle Slots: die Waffe in der Hand gegen die am Boden liegende tauschen.
   *
   * Der Client bietet das als "E" an, sobald er mit vollen Slots neben einer
   * Waffe steht. Die alte Waffe faellt mit ihrem Munitionsstand an den Boden,
   * die neue wandert in den gerade frei gewordenen Slot.
   */
  public swapNearestWeapon(
    player: Player,
    inventory: WeaponInventory,
    now: number
  ): WeaponId | null {
    // Die Spitzhacke bleibt im Gepaeck - ohne Schusswaffe gibt es nichts zu tauschen
    if (inventory.activeSlot <= 0) return null;

    let nearest: WeaponLoot | null = null;
    let nearestDistance = LOOT.pickupRadius + 0.6;

    for (const item of this.items.values()) {
      if (!(item instanceof WeaponLoot)) continue;
      // Bewusster Tausch per [E] - der Werfer darf die Waffe auch dann nehmen,
      // wenn sie eben erst gefallen ist. Nur das automatische Aufheben wartet
      // auf `armedAt`.

      const distance = Math.hypot(item.x - player.x, item.y - player.y, item.z - player.z);
      if (distance > nearestDistance) continue;

      nearest = item;
      nearestDistance = distance;
    }

    if (!nearest) return null;

    const weaponId = nearest.weaponId;
    const ammo = nearest.ammo ?? undefined;
    const reserve = nearest.reserve ?? undefined;

    const dropped = inventory.dropActive(now);
    if (!dropped) return null;

    this.remove(nearest.id);
    const picked = inventory.pickup(weaponId, now, ammo, reserve);

    if (!picked.ok) {
      // Sicherheitsnetz: nichts verloren - die eigene Waffe zurueck in den Slot
      inventory.pickup(dropped.id, now, dropped.ammo, dropped.reserve);
      return null;
    }

    this.dropWeapon(player, dropped, now);
    return weaponId;
  }

  /** Jeden Tick: Truhen-Timer, feste Spawns, Ablauf und Aufheben. */
  public update(
    now: number,
    players: Iterable<Player>,
    inventories: Map<string, WeaponInventory>,
    notify: LootPickupContext['notify']
  ): void {
    for (const chest of this.chests.values()) {
      if (!chest.closeIfDue(now)) continue;
      this.syncChest(chest);
    }

    for (const spawn of this.fixedSpawns) {
      if (now < spawn.nextAt) continue;
      spawn.nextAt = now + LOOT.fixedSpawnIntervalMs;

      // Keine zweite Waffe in unmittelbarer Naehe: dann wartet der Platz
      if (this.weaponNearby(spawn.x, spawn.z)) continue;

      this.spawn(
        new WeaponLoot(
          this.allocateId('spawn'),
          spawn.x,
          spawn.y,
          spawn.z,
          spawn.rarity,
          0,
          spawn.weaponId
        )
      );
    }

    // Feste Munitionskisten: liegen dauerhaft, kommen nach dem Aufheben wieder
    for (const site of this.ammoSites) {
      if (now < site.nextAt) continue;

      // Liegt dort noch eine Kiste (nicht aufgehoben), nicht doppelt legen
      const occupied = [...this.items.values()].some(
        (item) => Math.hypot(item.x - site.x, item.z - site.z) < 1
      );
      if (occupied) {
        site.nextAt = now + 2000;
        continue;
      }

      site.nextAt = now + AMMO_CRATE.respawnMs;

      this.spawn(
        new AmmoLoot(this.allocateId('ammo-crate'), site.x, site.y, site.z, AMMO_CRATE.baseAmount)
      );
    }

    const playerList = [...players];

    for (const [id, item] of [...this.items]) {
      if (item.isExpired(now)) {
        this.remove(id);
        continue;
      }

      const taker = playerList.find((player) => {
        if (!player.alive) return false;
        if (now < item.armedAt) return false;
        if (!item.canPickup(player)) return false;
        if (Math.hypot(player.x - item.x, player.y - item.y, player.z - item.z) > item.pickupRadius) {
          return false;
        }

        const inventory = inventories.get(player.id);

        // Volle Magazine sollen keine Kiste verbrauchen
        if (item.kind === 'ammo') {
          if (inventory && !inventory.hasAmmoRoom()) return false;
        }

        // Waffen brauchen einen freien Slot (Spitzhacke + 3 Waffen-Slots,
        // doppelte Waffen erlaubt). Ist alles voll, bleibt die Waffe liegen -
        // nichts wird automatisch weggeworfen, stattdessen tauscht [E] oder
        // [G] legt Platz frei.
        if (item.kind === 'weapon') {
          if (inventory && inventory.isFull()) return false;
        }

        return true;
      });

      if (!taker) continue;

      item.onPickup(taker, { inventory: inventories.get(taker.id), now, notify });
      this.remove(id);
    }
  }

  // --- Aufbau -------------------------------------------------------------

  private createChests(map: ArenaMap): void {
    for (const placement of map.chests) {
      const chest = new LootChest(
        placement.id,
        placement.x,
        placement.y,
        placement.z,
        placement.rotY,
        placement.tier,
        placement.weaponFree === true
      );
      this.chests.set(chest.id, chest);

      const schema = new LootChestSchemaClass();
      chest.writeSchema(schema);
      this.state.chests.set(chest.id, schema);
    }
  }

  private syncChest(chest: LootChest): void {
    const schema = this.state.chests.get(chest.id);
    if (!schema) return;
    schema.isOpened = chest.isOpened;
    schema.reopensAt = chest.reopensAt;
  }

  private createFixedSpawns(map: ArenaMap): void {
    // Hochgelegene Plaetze: nur ueber Rampen oder Bruecken erreichbar
    for (const spot of map.lootSpawns) {
      this.fixedSpawns.push({
        x: spot.x,
        y: spot.y,
        z: spot.z,
        weaponId: spot.weaponId,
        rarity: WEAPON_RARITY[spot.weaponId],
        nextAt: 0,
      });
    }
  }

  /** Plaetze der festen Munitionskisten (Startpunkte und Holzkisten). */
  private createAmmoSites(map: ArenaMap): void {
    for (const site of ammoCrateSites(map, this.terrain)) {
      this.ammoSites.push({ x: site.x, y: site.y, z: site.z, nextAt: 0 });
    }
  }

  /**
   * Beute vor einer Truhe: Schild, Munitionskiste und **hoechstens eine**
   * Waffe.
   *
   * Regeln (Karsten: "hoechstens eine Waffe pro Lootkiste, keine weitere Waffe
   * in unmittelbarer Umgebung"):
   *
   * - genau ein Waffen-Drop pro Truhe, nie zwei
   * - `weaponFree`-Truhen (feste Waffe steht daneben) werfen keine Waffe ab,
   *   sondern Gesundheit
   * - liegt im Umkreis `LOOT.weaponItemSpacing` schon eine Waffe am Boden,
   *   faellt keine zweite dazu
   */
  private dropChestLoot(chest: LootChest, now: number): void {
    const golden = chest.tier === 'golden';
    const base = chest.dropPoint();
    const expiresAt = now + LOOT.itemLifetimeMs;
    // Kurze Sperre: der Spieler soll sehen, was aus der Truhe faellt
    const armedAt = now + 700;

    // Immer ein Schildtrank
    this.spawn(
      new ShieldLoot(this.allocateId('shield'), base.x, base.y, base.z, 'rare', expiresAt, armedAt)
    );

    // Jede Truhe wirft zusaetzlich eine Munitionskiste - Nachschub ist knapp
    this.spawnAmmoCrate(
      base.x - Math.sin(chest.ry) * 0.9,
      base.y,
      base.z - Math.cos(chest.ry) * 0.9,
      now
    );

    const weaponAllowed = !chest.weaponFree && !this.weaponNearby(base.x, base.z);

    if (weaponAllowed) {
      const weaponId = CHEST_WEAPONS[Math.floor(Math.random() * CHEST_WEAPONS.length)] ?? 'sniper';
      const rarity: LootRarity = golden ? 'legendary' : WEAPON_RARITY[weaponId];

      this.spawn(
        new WeaponLoot(
          this.allocateId('weapon'),
          base.x + Math.sin(chest.ry) * 0.7,
          base.y,
          base.z + Math.cos(chest.ry) * 0.7,
          rarity,
          expiresAt,
          weaponId,
          armedAt
        )
      );
    } else {
      // Kein Platz fuer eine Waffe: Gesundheit statt einer zweiten Waffe
      this.spawn(
        new HealthLoot(
          this.allocateId('health'),
          base.x + Math.sin(chest.ry) * 0.7,
          base.y,
          base.z + Math.cos(chest.ry) * 0.7,
          'common',
          expiresAt,
          armedAt
        )
      );
    }

    // Zweiter Beutel: bei goldenen Truhen Heilung, sonst selten etwas Gesundheit
    if (golden || Math.random() < 0.3) {
      const angle = chest.ry - 0.8;
      this.spawn(
        new HealthLoot(
          this.allocateId('health'),
          base.x + Math.sin(angle) * 0.7,
          base.y,
          base.z + Math.cos(angle) * 0.7,
          'common',
          expiresAt,
          armedAt
        )
      );
    }
  }

  /**
   * Liegt in der Naehe schon eine Waffe am Boden?
   *
   * Verhindert, dass zwei Truhen nebeneinander je eine Waffe ausspucken und
   * sich die Drops stapeln.
   */
  private weaponNearby(x: number, z: number): boolean {
    for (const item of this.items.values()) {
      if (item.kind !== 'weapon') continue;
      if (Math.hypot(item.x - x, item.z - z) < LOOT.weaponItemSpacing) return true;
    }
    return false;
  }

  private allocateId(prefix: string): string {
    const id = `${prefix}-${this.nextId}`;
    this.nextId += 1;
    return id;
  }
}
