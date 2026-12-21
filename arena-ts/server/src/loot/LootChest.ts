import type { LootChestSchema } from '../schema/GameState.ts';
import { LOOT } from '@arena/shared/loot/LootTypes';
import type { ChestTier } from '@arena/shared/map/ArenaLayout';

/**
 * LootChest - eine interaktive Truhe.
 *
 * Zwei Wege oeffnen sie: die E-Taste in Reichweite oder genug Treffer. Beim
 * Oeffnen spuckt der LootManager Beute davor aus - hoechstens eine Waffe.
 * Nach 35 Sekunden schliesst sie sich und ist wieder befuellbar.
 */
export class LootChest {
  public isOpened = false;
  /** Zeitpunkt (ms), zu dem die Truhe wieder schliesst */
  public reopensAt = 0;
  /** Trefferpunkte, bis sie aufbricht */
  public hp = LOOT.chestHitPoints;

  constructor(
    public readonly id: string,
    public readonly x: number,
    public readonly y: number,
    public readonly z: number,
    /** Blickrichtung (Radiant) - bestimmt, wo der Loot landet */
    public readonly ry: number,
    /** 'normal' | 'golden' - die goldene Truhe steht auf dem Turm */
    public readonly tier: ChestTier = 'normal',
    /**
     * true = diese Truhe wirft keine Waffe ab.
     *
     * Kommt aus der Karte: steht direkt daneben eine feste Waffe, bleibt die
     * Truhe bei Schild, Munition und Gesundheit.
     */
    public readonly weaponFree = false
  ) {}

  public writeSchema(schema: LootChestSchema): void {
    schema.id = this.id;
    schema.x = this.x;
    schema.y = this.y;
    schema.z = this.z;
    schema.ry = this.ry;
    schema.tier = this.tier;
    schema.isOpened = this.isOpened;
    schema.reopensAt = this.reopensAt;
  }

  /**
   * Oeffnet die Truhe. Gibt zurueck, ob es tatsaechlich passiert ist
   * (eine offene Truhe laesst sich nicht doppelt oeffnen).
   */
  public open(now: number): boolean {
    if (this.isOpened) return false;

    this.isOpened = true;
    this.reopensAt = now + LOOT.chestRespawnMs;
    this.hp = LOOT.chestHitPoints;
    return true;
  }

  /** Schliesst sie, wenn die 35 Sekunden um sind. Gibt true bei Wechsel. */
  public closeIfDue(now: number): boolean {
    if (!this.isOpened) return false;
    if (now < this.reopensAt) return false;

    this.isOpened = false;
    this.reopensAt = 0;
    return true;
  }

  /** Treffer: gibt true, wenn die Truhe dadurch aufbricht. */
  public damage(amount: number, now: number): boolean {
    if (this.isOpened) return false;

    this.hp -= Math.max(0, amount);
    if (this.hp > 0) return false;

    return this.open(now);
  }

  /**
   * Punkt 0,95 m vor der Truhe in Blickrichtung, auf Standflaeche - dort
   * landen die Drops. `y` kommt von der Truhe, damit Loot aus der Turmtruhe
   * oben bleibt und nicht sieben Meter tiefer auf dem Boden auftaucht.
   */
  public dropPoint(): { x: number; y: number; z: number } {
    const distance = 0.95;
    return {
      x: this.x + Math.sin(this.ry) * distance,
      y: this.y,
      z: this.z + Math.cos(this.ry) * distance,
    };
  }
}
