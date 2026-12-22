import type { LootItemSchema, Player } from '../schema/GameState.ts';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';
import { PLAYER } from '@arena/shared/config/GameConfig';
import {
  LOOT,
  WEAPON_UNLOCK_BITS,
  rarityStyle,
  type LootRarity,
  type LootType,
} from '@arena/shared/loot/LootTypes';
import { lootHealAmount } from '@arena/shared/customization/BackpackConfig';
import type { WeaponInventory } from '../weapons/WeaponInventory.ts';

/**
 * BaseLootItem - gemeinsame Basis aller aufhebbaren Gegenstaende.
 *
 * Ein Item kennt seinen Platz, seine Seltenheit und seine Lebensdauer. Was beim
 * Aufheben passiert, entscheidet die Unterklasse in `apply()`; `canPickup()`
 * verhindert, dass man volle Sachen (HP, Schild) sinnlos einsammelt.
 *
 * Der Server haelt die Objekte in einer Map; das Schema ist nur die Kopie fuer
 * die Clients und wird ueber `writeSchema()` gefuellt.
 */

/** Was eine Unterklasse beim Aufheben braucht. */
export interface LootPickupContext {
  /** Inventar des Aufhebers (bei Bots ebenfalls vorhanden) */
  inventory: WeaponInventory | undefined;
  /** Zeitstempel in ms */
  now: number;
  /** Meldung an alle Clients ("loot-picked") */
  notify: (payload: {
    playerId: string;
    playerName: string;
    kind: LootType;
    label: string;
    rarity: LootRarity;
    color: number;
  }) => void;
}

export abstract class BaseLootItem {
  public abstract readonly kind: LootType;
  public abstract readonly label: string;

  constructor(
    public readonly id: string,
    public readonly x: number,
    public readonly y: number,
    public readonly z: number,
    public readonly rarity: LootRarity,
    /** 0 = bleibt liegen, sonst Zeitstempel in ms */
    public readonly expiresAt: number,
    /**
     * Ab wann das Item aufgehoben werden darf (ms). Frisch aus einer Truhe
     * gefallener Loot ist kurz gesperrt, damit man ihn sieht, statt ihn im
     * selben Tick einzusammeln.
     */
    public readonly armedAt: number = 0
  ) {}

  /** Darf dieser Spieler das Item aufheben? */
  public canPickup(player: Player): boolean {
    return player.alive;
  }

  /** Ab welchem Abstand (m) das Item aufhebbar ist. */
  public get pickupRadius(): number {
    return LOOT.pickupRadius;
  }

  /**
   * Beschriftung fuer die Meldung an den Client.
   *
   * Standard ist der feste Text; Loot mit Rucksack-Bonus (Sani) ueberschreibt
   * das und schreibt die tatsaechliche Menge hinein.
   */
  public pickupLabel(_player: Player): string {
    return this.label;
  }

  /** Aufheben: Unterklasse wendet die Wirkung an, dann wird benachrichtigt. */
  public onPickup(player: Player, context: LootPickupContext): void {
    if (!this.canPickup(player)) return;

    this.apply(player, context);

    context.notify({
      playerId: player.id,
      playerName: player.name,
      kind: this.kind,
      label: this.pickupLabel(player),
      rarity: this.rarity,
      color: rarityStyle(this.rarity).color,
    });
  }

  public isExpired(now: number): boolean {
    return this.expiresAt > 0 && now >= this.expiresAt;
  }

  /** Kopie fuer das Schema (wird nur einmal beim Erzeugen geschrieben). */
  public writeSchema(schema: LootItemSchema): void {
    schema.id = this.id;
    schema.kind = this.kind;
    schema.rarity = this.rarity;
    schema.weaponId = '';
    schema.x = this.x;
    schema.y = this.y + LOOT.hoverHeight;
    schema.z = this.z;
    schema.color = rarityStyle(this.rarity).color;
    schema.expiresAt = this.expiresAt;
  }

  protected abstract apply(player: Player, context: LootPickupContext): void;
}

/**
 * +40 Lebenspunkte, nur wenn nicht schon voll.
 *
 * Der Sani-Rucksack verstaerkt das um 40 % (+56). Die Menge wird deshalb erst
 * beim Aufheben berechnet - dieselbe Kiste ist fuer ihn mehr wert.
 */
export class HealthLoot extends BaseLootItem {
  public readonly kind: LootType = 'health';
  public readonly label = `+${LOOT.healthAmount} Leben`;

  public override canPickup(player: Player): boolean {
    return super.canPickup(player) && player.hp < PLAYER.maxHp;
  }

  public amountFor(player: Player): number {
    return lootHealAmount(player.backpackId, LOOT.healthAmount);
  }

  public override pickupLabel(player: Player): string {
    return `+${this.amountFor(player)} Leben`;
  }

  protected apply(player: Player): void {
    player.hp = Math.min(PLAYER.maxHp, player.hp + this.amountFor(player));
  }
}

/** +50 Schildpunkte (Sani: +40 %), nur solange der Schild nicht voll ist. */
export class ShieldLoot extends BaseLootItem {
  public readonly kind: LootType = 'shield';
  public readonly label = `+${LOOT.shieldAmount} Schild`;

  public override canPickup(player: Player): boolean {
    return super.canPickup(player) && player.shield < player.maxShield;
  }

  public amountFor(player: Player): number {
    return lootHealAmount(player.backpackId, LOOT.shieldAmount);
  }

  public override pickupLabel(player: Player): string {
    return `+${this.amountFor(player)} Schild`;
  }

  protected apply(player: Player): void {
    player.shield = Math.min(player.maxShield, player.shield + this.amountFor(player));
  }
}

/**
 * Waffe aufheben: landet in einem freien Slot.
 *
 * Sind alle Slots belegt, bleibt die Waffe liegen - der LootManager prueft das
 * schon vorher, hier ist es nur das Sicherheitsnetz. Dieselbe Waffe ein
 * zweites Mal aufzuheben ist ausdruecklich erlaubt und belegt dann einen
 * weiteren Slot mit eigener Munition.
 *
 * Eine per [G] abgelegte Waffe traegt ihren Munitionsstand mit (`ammo`,
 * `reserve`); im Schema steht das Magazin in `amount`.
 */
export class WeaponLoot extends BaseLootItem {
  public readonly kind: LootType = 'weapon';

  constructor(
    id: string,
    x: number,
    y: number,
    z: number,
    rarity: LootRarity,
    expiresAt: number,
    public readonly weaponId: WeaponId,
    armedAt = 0,
    /** Munition im Magazin; `null` = volle Waffe */
    public readonly ammo: number | null = null,
    /** Reservemunition; `null` = volle Waffe */
    public readonly reserve: number | null = null
  ) {
    super(id, x, y, z, rarity, expiresAt, armedAt);
  }

  public get label(): string {
    return WEAPON_LABELS[this.weaponId] ?? this.weaponId;
  }

  public override writeSchema(schema: LootItemSchema): void {
    super.writeSchema(schema);
    schema.weaponId = this.weaponId;
    schema.amount = this.ammo ?? 0;
  }

  protected apply(player: Player, context: LootPickupContext): void {
    const inventory = context.inventory;
    if (!inventory) return;

    const picked = inventory.pickup(
      this.weaponId,
      context.now,
      this.ammo ?? undefined,
      this.reserve ?? undefined
    );
    if (!picked.ok) return;

    player.activeSlot = inventory.activeSlot;
    player.currentWeaponId = inventory.currentId;
    player.weaponMask = inventory.mask;
  }
}

const WEAPON_LABELS: Readonly<Record<string, string>> = {
  pickaxe: 'Spitzhacke',
  pistol: 'Pistole',
  shotgun: 'Schrotflinte',
  blaster: 'Blaster',
  lmg: 'Maschinengewehr',
  flamethrower: 'Flammenwerfer',
  sniper: 'Scharfschütze',
  minigun: 'Minigun',
  rocket: 'Raketenwerfer',
};
