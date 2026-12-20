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
import type { WeaponInventory } from '../weapons/WeaponInventory.ts';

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

        // Volle Magazine sollen keine Kiste verbrauchen
        if (item.kind === 'ammo') {
          const inventory = inventories.get(player.id);
          if (inventory && !inventory.hasAmmoRoom(player.weaponMask)) return false;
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
        placement.tier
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
   * Zwei bis drei Drops vor der Truhe - die goldene Truhe auf dem Turm spuckt
   * immer drei aus und enthaelt garantiert eine Waffe der oberen Klasse.
   */
  private dropChestLoot(chest: LootChest, now: number): void {
    const golden = chest.tier === 'golden';
    const dropCount = golden
      ? LOOT.chestDropsMax
      : LOOT.chestDropsMin + Math.floor(Math.random() * (LOOT.chestDropsMax - LOOT.chestDropsMin + 1));
    const base = chest.dropPoint();
    const expiresAt = now + LOOT.itemLifetimeMs;
    // Kurze Sperre: der Spieler soll sehen, was aus der Truhe faellt
    const armedAt = now + 700;

    // Immer ein Schildtrank, dazu Waffen (und selten etwas Gesundheit)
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

    for (let index = 1; index < dropCount; index += 1) {
      const weaponId = CHEST_WEAPONS[Math.floor(Math.random() * CHEST_WEAPONS.length)] ?? 'sniper';

      const angle = chest.ry + (index - 1) * 0.9;
      const x = base.x + Math.sin(angle) * 0.7;
      const z = base.z + Math.cos(angle) * 0.7;

      // Der erste Beutel ist immer eine Waffe - eine Truhe ohne Waffe waere
      // eine Enttaeuschung. Erst danach darf es Gesundheit sein.
      if (!golden && index > 1 && Math.random() < 0.25) {
        this.spawn(
          new HealthLoot(this.allocateId('health'), x, base.y, z, 'common', expiresAt, armedAt)
        );
      } else {
        // Goldene Truhe: garantiert eine Waffe, nie Gesundheit
        const rarity: LootRarity = golden ? 'legendary' : WEAPON_RARITY[weaponId];
        this.spawn(
          new WeaponLoot(
            this.allocateId('weapon'),
            x,
            base.y,
            z,
            rarity,
            expiresAt,
            weaponId,
            armedAt
          )
        );
      }
    }
  }

  private allocateId(prefix: string): string {
    const id = `${prefix}-${this.nextId}`;
    this.nextId += 1;
    return id;
  }
}
