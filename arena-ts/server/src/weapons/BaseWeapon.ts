import type { Vec3Like } from '@arena/shared/config/GameConfig';
import type { WeaponId, WeaponStats } from '@arena/shared/weapons/WeaponTypes';

/** Ein einzelnes Projektil, das eine Waffe erzeugen will. */
export interface ShotSpec {
  direction: Vec3Like;
  damage: number;
  speed: number;
}

/** Alles, was eine Waffe zum Schießen wissen muss. */
export interface FireContext {
  origin: Vec3Like;
  direction: Vec3Like;
  ownerId: string;
  color: number;
  weaponId: WeaponId;
  /** Der Raum haengt das Projektil hier ein. */
  spawn: (shot: ShotSpec) => void;
}

/**
 * BaseWeapon - gemeinsame Mechanik aller Waffen.
 *
 * Kueammert sich um Feuerrate, Munition und Nachladen. Was beim Schuss konkret
 * passiert (ein Projektil, fuenf mit Streuung, ...), entscheidet die Unterklasse
 * in spawnProjectiles().
 */
export abstract class BaseWeapon {
  public readonly stats: WeaponStats;

  protected ammoCount: number;
  protected reloading = false;
  protected reloadEndsAt = 0;
  protected nextShotAt = 0;

  constructor(stats: WeaponStats) {
    this.stats = stats;
    this.ammoCount = stats.magazineSize;
  }

  public get id(): WeaponId {
    return this.stats.id;
  }

  public get ammo(): number {
    return this.ammoCount;
  }

  public get isReloading(): boolean {
    return this.reloading;
  }

  public get reloadFinishedAt(): number {
    return this.reloadEndsAt;
  }

  /** Munition auf das Magazin der Waffe auffuellen und Zustand loeschen. */
  public reset(): void {
    this.ammoCount = this.stats.magazineSize;
    this.reloading = false;
    this.reloadEndsAt = 0;
    this.nextShotAt = 0;
  }

  /**
   * Versucht zu schießen. Gibt zurueck, ob wirklich ein Schuss entstanden ist.
   * Bei leerem Magazin wird automatisch nachgeladen.
   */
  public tryFire(now: number, context: FireContext): boolean {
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
    if (this.ammoCount >= this.stats.magazineSize) return false;

    this.reloading = true;
    this.reloadEndsAt = now + this.stats.reloadTimeMs;
    return true;
  }

  /** Muss zyklisch aufgerufen werden, damit Nachladen auch ohne Schuss endet. */
  public update(now: number): void {
    this.finishReloadIfDue(now);
  }

  /** Abstrakt: hier entstehen die konkreten Projektile. */
  public abstract spawnProjectiles(context: FireContext): void;

  protected finishReloadIfDue(now: number): void {
    if (!this.reloading) return;
    if (now < this.reloadEndsAt) return;

    this.ammoCount = this.stats.magazineSize;
    this.reloading = false;
    this.reloadEndsAt = 0;
  }
}
