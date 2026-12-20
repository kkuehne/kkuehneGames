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
  /** Der Raum haengt das Projektil hier ein. */
  spawn: (shot: ShotSpec) => void;
}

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

  constructor(stats: WeaponStats) {
    this.stats = stats;
    this.ammoCount = this.capacity;
  }

  public get id(): WeaponId {
    return this.stats.id;
  }

  public get ammo(): number {
    return this.ammoCount;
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
    const next = Math.max(0.1, multiplier);
    if (Math.abs(next - this.ammoMultiplier) < 1e-6) return;

    const wasFull = this.ammoCount >= this.capacity;
    this.ammoMultiplier = next;
    this.ammoCount = wasFull ? this.capacity : Math.min(this.capacity, this.ammoCount);
  }

  /** Munition nachfuellen (Munitionskiste), ohne das Magazin zu ueberschreiten. */
  public addAmmo(amount: number): number {
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    const before = this.ammoCount;
    this.ammoCount = Math.min(this.capacity, this.ammoCount + Math.floor(amount));
    return this.ammoCount - before;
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

  /** Munition auf das Magazin der Waffe auffuellen und Zustand loeschen. */
  public reset(): void {
    this.ammoCount = this.capacity;
    this.reloading = false;
    this.reloadEndsAt = 0;
    this.nextShotAt = 0;
    this.lastAttemptAt = 0;
  }

  /**
   * Versucht zu schiessen. Gibt zurueck, ob wirklich ein Schuss entstanden ist.
   * Bei leerem Magazin wird automatisch nachgeladen.
   */
  public tryFire(now: number, context: FireContext): boolean {
    this.lastAttemptAt = now;
    this.finishReloadIfDue(now);

    if (this.reloading) return false;
    if (now < this.nextShotAt) return false;

    if (this.ammoCount <= 0) {
      this.reload(now);
      return false;
    }

    this.ammoCount -= 1;
    this.nextShotAt = now + this.stats.fireRateMs;

    this.spawnProjectiles(context);

    if (this.ammoCount <= 0) this.reload(now);

    return true;
  }

  /** Startet das Nachladen, wenn es etwas zu laden gibt. */
  public reload(now: number): boolean {
    if (this.reloading) return false;
    if (this.ammoCount >= this.capacity) return false;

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

  protected finishReloadIfDue(now: number): void {
    if (!this.reloading) return;
    if (now < this.reloadEndsAt) return;

    this.ammoCount = this.capacity;
    this.reloading = false;
    this.reloadEndsAt = 0;
  }
}
