import type { ArenaMap } from '@arena/shared/map/MapTemplates';
import { AMMO_CRATE } from '@arena/shared/loot/LootTypes';
import { ammoPickupAmount } from '@arena/shared/customization/BackpackConfig';
import type { TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import type { LootItemSchema, Player } from '../schema/GameState.ts';
import { BaseLootItem, type LootPickupContext } from './BaseLootItem.ts';

/**
 * AmmoLoot - Munitionskisten auf der Karte und in Truhen.
 *
 * Jeder kann sie aufheben, aber nicht jeder gleich viel: der Munitions-
 * Rucksack nimmt 100 % der Kiste, alle anderen 35 %. Die Menge wird deshalb
 * erst beim Aufheben aus dem Rucksack des Aufhebers berechnet - im Schema
 * steht nur der Basiswert.
 *
 * Die Kisten sind keine Beute-Waffen: sie fuellen die Reserve vorhandener
 * Waffen auf und schalten nichts frei. Gesperrte Waffen bleiben aussen vor.
 */
export class AmmoLoot extends BaseLootItem {
  public readonly kind = 'ammo' as const;
  public readonly label = 'Munitionskiste';

  constructor(
    id: string,
    x: number,
    y: number,
    z: number,
    /** Schuss je Waffe vor dem Rucksack-Multiplikator */
    public readonly baseAmount: number = AMMO_CRATE.baseAmount,
    expiresAt = 0,
    armedAt = 0
  ) {
    super(id, x, y, z, 'common', expiresAt, armedAt);
  }

  /** Wie viel dieser Spieler aus der Kiste bekommt. */
  public amountFor(player: Player): number {
    return ammoPickupAmount(player.backpackId, this.baseAmount);
  }

  public override get pickupRadius(): number {
    return AMMO_CRATE.pickupRadius;
  }

  public override writeSchema(schema: LootItemSchema): void {
    super.writeSchema(schema);
    schema.amount = this.baseAmount;
  }

  protected apply(player: Player, context: LootPickupContext): void {
    // Jeder Slot bekommt seine Portion - zwei Schrotflinten bekommen beide ihre
    context.inventory?.addAmmo(this.amountFor(player));
  }
}

export interface AmmoCrateSite {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Feste Plaetze fuer Munitionskisten - deterministisch aus der Karte.
 *
 * Genommen werden Startpunkte und Holzkisten: beides steht auf dem Boden und
 * ist von jeder Seite erreichbar. Die Kiste landet 2 m daneben (Richtung
 * Kartenmitte), damit sie nicht im Startpunkt oder im Holz steckt. Die Hoehe
 * kommt aus der Landschaft - so schwebt keine Kiste ueber einem Hang.
 */
export function ammoCrateSites(
  map: ArenaMap,
  terrain: TerrainGenerator | null,
  limit: number = AMMO_CRATE.sitesPerMap
): AmmoCrateSite[] {
  const sites: AmmoCrateSite[] = [];
  const wanted = Math.max(0, Math.floor(limit));

  const push = (x: number, z: number, y?: number): void => {
    if (sites.length >= wanted) return;
    // Nicht doppelt am selben Fleck
    if (sites.some((site) => Math.hypot(site.x - x, site.z - z) < 4)) return;

    const groundY = y ?? (terrain ? terrain.getHeightAt(x, z) : 0);
    sites.push({ x, y: groundY, z });
  };

  const offset = (x: number, z: number, distance: number): { x: number; z: number } => {
    const length = Math.hypot(x, z);
    if (length < 0.5) return { x: x + distance, z };
    return { x: x - (x / length) * distance, z: z - (z / length) * distance };
  };

  // Jeder zweite Startpunkt: dort kommt jeder vorbei, die Kiste liegt daneben
  for (const [index, spawn] of map.spawnPoints.entries()) {
    if (index % 2 === 1) continue;
    const point = offset(spawn.x, spawn.z, 2);
    push(point.x, point.z, spawn.y);
  }

  // Holzkisten als zweite Reihe: Bodenkontakt garantiert
  for (const crate of map.crates) {
    const point = offset(crate.x, crate.z, 2.1);
    // `crate.y` ist die Mitte - die Unterkante ist der Boden
    push(point.x, point.z, crate.y - crate.h / 2);
  }

  return sites;
}
