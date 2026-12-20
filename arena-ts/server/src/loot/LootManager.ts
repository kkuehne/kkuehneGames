import type { GameState, Player } from '../schema/GameState.ts';
import { LootChestSchema as LootChestSchemaClass, LootItemSchema as LootItemSchemaClass } from '../schema/GameState.ts';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';
import { CRATES } from '@arena/shared/config/GameConfig';
import {
  CHEST_WEAPONS,
  LOOT,
  WEAPON_RARITY,
  type LootRarity,
} from '@arena/shared/loot/LootTypes';
import type { WeaponInventory } from '../weapons/WeaponInventory.ts';

import {
  BaseLootItem,
  HealthLoot,
  ShieldLoot,
  WeaponLoot,
  type LootPickupContext,
} from './BaseLootItem.ts';
import { LootChest } from './LootChest.ts';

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

/** Platzierung einer Truhe (y = Standflaeche). */
interface ChestPlacement {
  x: number;
  z: number;
  /** Wenn gesetzt: Truhe steht oben auf dieser Kiste */
  onCrate?: { x: number; z: number };
  /** Blickrichtung des Deckels */
  ry: number;
}

const CHEST_PLACEMENTS: readonly ChestPlacement[] = [
  // Hinter Deckungen im offenen Feld. ry zeigt mit der Vorderseite zur
  // Arenamitte, damit der Loot dort landet, wo Spieler ankommen.
  { x: 0, z: -18, ry: 0 },
  { x: 0, z: 18, ry: Math.PI },
  { x: -16, z: 0, ry: Math.PI / 2 },
  { x: 16, z: 0, ry: -Math.PI / 2 },
  // Auf Kisten-Plateaus (springen oder Rampe bauen)
  { x: -6, z: -6, ry: Math.PI / 4, onCrate: { x: -6, z: -6 } },
  { x: 18, z: 18, ry: -Math.PI * 0.75, onCrate: { x: 18, z: 18 } },
];

/**
 * LootManager - alle Items und Truhen der Arena.
 *
 * Haelt die Server-Objekte, schreibt ihre Kopie ins Schema und prueft jeden
 * Tick, ob ein Spieler nah genug an einem Item steht. Feste Spawns auf hohen
 * Kisten kommen nach einer Weile zurueck, Truhen schliessen sich nach 35 s.
 */
export class LootManager {
  private readonly items = new Map<string, BaseLootItem>();
  private readonly chests = new Map<string, LootChest>();
  private readonly fixedSpawns: FixedSpawn[] = [];
  private nextId = 1;

  constructor(private readonly state: GameState) {
    this.createChests();
    this.createFixedSpawns();
  }

  // --- Truhen -------------------------------------------------------------

  public getChest(id: string): LootChest | undefined {
    return this.chests.get(id);
  }

  /** Alle Truhen fuer die Physik - Schuesse sollen sie treffen koennen. */
  public chestBodies(): Array<{ id: string; x: number; y: number; z: number }> {
    return [...this.chests.values()].map((chest) => ({
      id: chest.id,
      x: chest.x,
      y: chest.y + 0.45,
      z: chest.z,
    }));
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

    const playerList = [...players];

    for (const [id, item] of [...this.items]) {
      if (item.isExpired(now)) {
        this.remove(id);
        continue;
      }

      const taker = playerList.find(
        (player) =>
          player.alive &&
          now >= item.armedAt &&
          item.canPickup(player) &&
          Math.hypot(player.x - item.x, player.y - item.y, player.z - item.z) <= LOOT.pickupRadius
      );

      if (!taker) continue;

      item.onPickup(taker, { inventory: inventories.get(taker.id), now, notify });
      this.remove(id);
    }
  }

  // --- Aufbau -------------------------------------------------------------

  private createChests(): void {
    for (const placement of CHEST_PLACEMENTS) {
      const y = placement.onCrate ? this.crateTop(placement.onCrate) : 0;
      const id = this.allocateId('chest');

      const chest = new LootChest(id, placement.x, y, placement.z, placement.ry);
      this.chests.set(id, chest);

      const schema = new LootChestSchemaClass();
      chest.writeSchema(schema);
      this.state.chests.set(id, schema);
    }
  }

  private syncChest(chest: LootChest): void {
    const schema = this.state.chests.get(chest.id);
    if (!schema) return;
    schema.isOpened = chest.isOpened;
    schema.reopensAt = chest.reopensAt;
  }

  private crateTop(at: { x: number; z: number }): number {
    const crate = CRATES.find((entry) => entry.x === at.x && entry.z === at.z);
    return crate ? crate.h : 0;
  }

  private createFixedSpawns(): void {
    // Hochgelegene Plaetze: nur mit Rampe oder Sprung erreichbar
    const spots: Array<{ x: number; z: number; weaponId: WeaponId }> = [
      { x: -18, z: -18, weaponId: 'sniper' },
      { x: 2, z: -12, weaponId: 'minigun' },
      { x: -6, z: 6, weaponId: 'rocket' },
    ];

    for (const spot of spots) {
      const crate = CRATES.find((entry) => entry.x === spot.x && entry.z === spot.z);
      if (!crate) continue;

      this.fixedSpawns.push({
        x: spot.x,
        y: crate.h,
        z: spot.z,
        weaponId: spot.weaponId,
        rarity: WEAPON_RARITY[spot.weaponId],
        nextAt: 0,
      });
    }
  }

  /** Zwei bis drei Drops vor der Truhe. */
  private dropChestLoot(chest: LootChest, now: number): void {
    const dropCount =
      LOOT.chestDropsMin + Math.floor(Math.random() * (LOOT.chestDropsMax - LOOT.chestDropsMin + 1));
    const base = chest.dropPoint();
    const expiresAt = now + LOOT.itemLifetimeMs;
    // Kurze Sperre: der Spieler soll sehen, was aus der Truhe faellt
    const armedAt = now + 700;

    // Immer ein Schildtrank, dazu Waffen (und selten etwas Gesundheit)
    this.spawn(
      new ShieldLoot(this.allocateId('shield'), base.x, base.y, base.z, 'rare', expiresAt, armedAt)
    );

    for (let index = 1; index < dropCount; index += 1) {
      const weaponId = CHEST_WEAPONS[Math.floor(Math.random() * CHEST_WEAPONS.length)] ?? 'sniper';

      const angle = chest.ry + (index - 1) * 0.9;
      const x = base.x + Math.sin(angle) * 0.7;
      const z = base.z + Math.cos(angle) * 0.7;

      if (Math.random() < 0.25) {
        this.spawn(
          new HealthLoot(this.allocateId('health'), x, base.y, z, 'common', expiresAt, armedAt)
        );
      } else {
        this.spawn(
          new WeaponLoot(
            this.allocateId('weapon'),
            x,
            base.y,
            z,
            WEAPON_RARITY[weaponId],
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
