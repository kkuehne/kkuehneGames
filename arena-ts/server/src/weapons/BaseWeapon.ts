import type { Vec3Like } from '@arena/shared/config/GameConfig';
import type {
  ProjectileKind,
  WeaponId,
  WeaponStats,
} from '@arena/shared/weapons/WeaponTypes';

/**
 * Ein einzelnes Projektil, das eine Waffe erzeugen will.
 *
 * Die Ballistik wird aus den WeaponStats mitgegeben, damit der Raum nicht wissen
 * muss, welche Waffe geschossen hat.
 */
export interface ShotSpec {
  direction: Vec3Like;
  damage: number;
  speed: number;
  gravityScale: number;
  acceleration: number;
  maxSpeed: number;
  damageFalloffStart: number;
  damageFalloffEnd: number;
  damageFalloffMin: number;
  kind: ProjectileKind;
  explosionRadius: number;
  /** Bauteile, die das Projektil durchschlaegt */
  pierce: number;
}

/** Alles, was eine Waffe zum Schiessen wissen muss. */
export interface FireContext {
  origin: Vec3Like;
  direction: Vec3Like;
  ownerId: string;
  color: number;
  weaponId: WeaponId;
  /** Zielfernrohr aktiv? Nur die Sniper unterscheidet Hüftschuss und Scope. */
  zoom?: boolean;
  /** Waffe ist aufgelegt (Zweibein an Kante bzw. liegend) */
  mounted?: boolean;
  /** Spieler liegt - zaehlt fuer die Waffenregeln wie aufgelegt */
  prone?: boolean;
  /** Ausdauer unter 15 %: schwere Waffen streuen im Stehen staerker */
  exhausted?: boolean;
  /** Der Raum haengt das Projektil hier ein. */
  spawn: (shot: ShotSpec) => void;
}

/** Ergebnis eines Abdrueckens - der Raum unterscheidet Schuss und Trockenklick. */
export type FireResult = 'fired' | 'dry' | 'reloading' | 'cooldown' | 'empty-magazine';

/**
 * Wie eine Waffe ihren Schaden zustellt.
 *
 * `projectile` = normaler Schuss, `melee` = kurzer Strahl (Spitzhacke),
 * `cone` = Flammenwerfer (Kegel im Nahbereich, kein Projektil). Der Raum
 * verzweigt genau einmal ueber diesen Wert - nicht ueber jede Waffenart.
 */
export type WeaponDelivery = 'projectile' | 'melee' | 'cone';

/** Baut die Projektil-Angaben aus den Waffenwerten. */
export function buildShot(
  stats: WeaponStats,
  direction: Vec3Like,
  damage: number = stats.damage
): ShotSpec {
  return {
    direction,
    damage,
    speed: stats.projectileSpeed,
    gravityScale: stats.gravityScale,
    acceleration: stats.acceleration,
    maxSpeed: stats.maxSpeed,
    damageFalloffStart: stats.damageFalloffStart,
    damageFalloffEnd: stats.damageFalloffEnd,
    damageFalloffMin: stats.damageFalloffMin,
    kind: stats.projectileKind,
    explosionRadius: stats.explosionRadius,
    pierce: stats.pierce,
  };
}

/**
 * BaseWeapon - gemeinsame Mechanik aller Waffen.
 *
 * Kuemmert sich um Feuerrate, Munition und Nachladen. Was beim Schuss konkret
 * passiert (ein Projektil, fuenf mit Streuung, Anlaufzeit, ...), entscheidet die
 * Unterklasse in spawnProjectiles() bzw. tryFire().
 */
export abstract class BaseWeapon {
  public readonly stats: WeaponStats;

  protected ammoCount: number;
  /** Munition ausserhalb des Magazins */
  protected reserveCount: number;
  protected reloading = false;
  protected reloadEndsAt = 0;
  protected nextShotAt = 0;
  /** Letzter Schussversuch - die Minigun erkennt daran den gehaltenen Abzug. */
  protected lastAttemptAt = 0;
  /**
   * Magazin-Multiplikator (Munitions-Rucksack: 1.75).
   *
   * Die Waffe selbst kennt keinen Rucksack - der Raum setzt den Wert beim
   * Beitritt. `capacity` ist damit die eine Zahl, gegen die geladen wird.
   */
  protected ammoMultiplier = 1;
  /** Zeitpunkt des letzten Trockenklicks (0 = keiner) */
  private dryFireAt = 0;
  private lastResult: FireResult = 'cooldown';

  constructor(stats: WeaponStats) {
    this.stats = stats;
    this.ammoCount = this.capacity;
    this.reserveCount = this.maxReserve;
  }

  public get id(): WeaponId {
    return this.stats.id;
  }

  public get ammo(): number {
    return this.stats.infiniteAmmo ? 1 : this.ammoCount;
  }

  /** Reservemunition ausserhalb des Magazins (Spitzhacke: 0). */
  public get reserve(): number {
    return this.stats.infiniteAmmo ? 0 : this.reserveCount;
  }

  public get maxReserve(): number {
    return Math.max(0, Math.floor(this.stats.reserveAmmo));
  }

  public get lastFireResult(): FireResult {
    return this.lastResult;
  }

  /** Zustellart dieser Waffe (Standard: Projektil, Nahkampf erbt von den Stats). */
  public get delivery(): WeaponDelivery {
    return this.stats.melee ? 'melee' : 'projectile';
  }

  /** Einmalig true, wenn seit dem letzten Abfragen ein Trockenklick passierte. */
  public consumeDryFire(): boolean {
    if (this.dryFireAt === 0) return false;
    this.dryFireAt = 0;
    return true;
  }

  /** Magazingroesse inklusive Rucksack-Bonus. */
  public get capacity(): number {
    return Math.max(1, Math.round(this.stats.magazineSize * this.ammoMultiplier));
  }

  /**
   * Rucksack-Multiplikator setzen.
   *
   * Ein volles Magazin wird mitgezogen, ein teilgefuelltes nur gedeckelt -
   * niemand bekommt beim Ausruesten Munition geschenkt, aber ein volles
   * Magazin bleibt voll.
   */
  public setAmmoMultiplier(multiplier: number): void {
    if (this.stats.infiniteAmmo) return;
    const next = Math.max(0.1, multiplier);
    if (Math.abs(next - this.ammoMultiplier) < 1e-6) return;

    const wasFull = this.ammoCount >= this.capacity;
    this.ammoMultiplier = next;
    this.ammoCount = wasFull ? this.capacity : Math.min(this.capacity, this.ammoCount);
  }

  /** Reservemunition nachfuellen (Munitionskiste), gedeckelt auf `maxReserve`. */
  public addAmmo(amount: number): number {
    if (this.stats.infiniteAmmo) return 0;
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    const before = this.reserveCount;
    this.reserveCount = Math.min(this.maxReserve, this.reserveCount + Math.floor(amount));
    return this.reserveCount - before;
  }

  public get isReloading(): boolean {
    return this.reloading;
  }

  public get reloadFinishedAt(): number {
    return this.reloadEndsAt;
  }

  /** Hitze 0..1 (nur Waffen mit Ueberhitzung nutzen das) */
  public get heat(): number {
    return 0;
  }

  /** true = Waffe ist ueberhitzt und gesperrt */
  public get isOverheated(): boolean {
    return false;
  }

  /**
   * Munitionsstand direkt setzen (abgelegte Waffe wieder aufheben).
   *
   * Eine per [G] weggeworfene Waffe traegt ihren Restmunition-Stand als Loot
   * weiter; beim Aufheben landet genau dieser Stand wieder im Magazin.
   */
  public setAmmoState(ammo: number, reserve: number): void {
    if (this.stats.infiniteAmmo) return;
    const nextAmmo = Number.isFinite(ammo) ? Math.floor(ammo) : 0;
    const nextReserve = Number.isFinite(reserve) ? Math.floor(reserve) : 0;
    this.ammoCount = Math.max(0, Math.min(this.capacity, nextAmmo));
    this.reserveCount = Math.max(0, Math.min(this.maxReserve, nextReserve));
    this.reloading = false;
    this.reloadEndsAt = 0;
    this.nextShotAt = 0;
  }

  /** Munition auf das Magazin der Waffe auffuellen und Zustand loeschen. */
  public reset(): void {
    this.ammoCount = this.capacity;
    this.reserveCount = this.maxReserve;
    this.reloading = false;
    this.reloadEndsAt = 0;
    this.nextShotAt = 0;
    this.lastAttemptAt = 0;
    this.dryFireAt = 0;
    this.lastResult = 'cooldown';
  }

  /**
   * Versucht zu schiessen. Gibt zurueck, ob wirklich ein Schuss entstanden ist.
   * Bei leerem Magazin wird automatisch nachgeladen.
   */
  public tryFire(now: number, context: FireContext): boolean {
    this.lastAttemptAt = now;
    this.finishReloadIfDue(now);

    if (this.reloading) {
      this.lastResult = 'reloading';
      return false;
    }
    if (now < this.nextShotAt) {
      this.lastResult = 'cooldown';
      return false;
    }

    if (!this.stats.infiniteAmmo) {
      if (this.ammoCount <= 0) {
        if (this.reserveCount > 0) {
          this.reload(now);
          this.lastResult = 'empty-magazine';
          return false;
        }

        // Trockenklick: weder Magazin noch Reserve vorhanden
        this.dryFireAt = now;
        this.lastResult = 'dry';
        return false;
      }

      this.ammoCount -= 1;
    } else {
      this.lastResult = 'fired';
    }

    this.nextShotAt = now + this.fireCooldownMs(context);

    this.spawnProjectiles(context);
    this.lastResult = 'fired';

    if (!this.stats.infiniteAmmo && this.ammoCount <= 0 && this.reserveCount > 0) {
      this.reload(now);
    }

    return true;
  }

  /** Startet das Nachladen, wenn es etwas zu laden gibt. */
  public reload(now: number): boolean {
    if (this.stats.infiniteAmmo) return false;
    if (this.reloading) return false;
    if (this.ammoCount >= this.capacity) return false;
    if (this.reserveCount <= 0) return false;

    this.reloading = true;
    this.reloadEndsAt = now + this.stats.reloadTimeMs;
    return true;
  }

  /** Muss zyklisch aufgerufen werden, damit Nachladen auch ohne Schuss endet. */
  public update(now: number): void {
    this.finishReloadIfDue(now);
  }

  /**
   * Vorwaermen ohne Schuss (Minigun per Rechtsklick). Standard: nichts.
   * Waffen mit Anlaufzeit ueberschreiben das.
   */
  public setSpinHeld(_held: boolean, _now: number): void {}

  /** Abstrakt: hier entstehen die konkreten Projektile. */
  public abstract spawnProjectiles(context: FireContext): void;

  /**
   * Zeit bis zum naechsten Schuss. Standard ist die Waffen-Feuerrate;
   * Unterklassen duerfen sie situationsabhaengig verkuerzen (LMG aufgelegt).
   */
  protected fireCooldownMs(_context: FireContext): number {
    return this.stats.fireRateMs;
  }

  protected finishReloadIfDue(now: number): void {
    if (!this.reloading) return;
    if (now < this.reloadEndsAt) return;

    const needed = Math.max(0, this.capacity - this.ammoCount);
    const loaded = Math.min(needed, this.reserveCount);
    this.ammoCount += loaded;
    this.reserveCount -= loaded;
    this.reloading = false;
    this.reloadEndsAt = 0;
  }
}
