import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/** So lange nach dem letzten Schussversuch laeuft das Laufbuendel noch nach. */
const SPIN_DECAY_MS = 280;

/**
 * Minigun - Anlaufzeit statt Sofortfeuer.
 *
 * Beim ersten Schussversuch beginnt das Laufbuendel zu drehen. Erst nach
 * `spinUpMs` (450 ms) faellt der erste Schuss; waehrend der Anlaufzeit wird
 * keine Munition verbraucht. Bleibt der Abzug laenger als 280 ms los, faellt die
 * Drehzahl wieder ab und der naechste Druck beginnt von vorn.
 */
export class MinigunWeapon extends BaseWeapon {
  private spinning = false;
  /** null = kein Anlauf. 0 waere ein gueltiger Zeitstempel, deshalb null. */
  private spinStartedAt: number | null = null;
  /** Rechtsklick-Vorwaermen aktiv (ohne Schuss) */
  private spinHeld = false;

  constructor() {
    super(WEAPONS.minigun);
  }

  public get spunUp(): boolean {
    return this.spinning && this.spinElapsed(Date.now()) >= this.stats.spinUpMs;
  }

  /** 0..1 - wie weit der Anlauf fortgeschritten ist (fuer Tests/Diagnose). */
  public spinRatio(now: number): number {
    if (!this.spinning || this.stats.spinUpMs <= 0) return 0;
    return Math.min(1, this.spinElapsed(now) / this.stats.spinUpMs);
  }

  public override tryFire(now: number, context: FireContext): boolean {
    if (!this.spinning) {
      this.spinning = true;
      this.spinStartedAt = now;
    }

    this.lastAttemptAt = now;

    if (this.spinElapsed(now) < this.stats.spinUpMs) return false;

    return super.tryFire(now, context);
  }

  /**
   * Vorwaermen per Rechtsklick: startet den Anlauf, ohne Munition zu kosten.
   * Der Anlauf bleibt bestehen, bis der Abzug laenger als SPIN_DECAY_MS liegt.
   */
  public override setSpinHeld(held: boolean, now: number): void {
    this.spinHeld = held;
    if (!held) return;

    if (!this.spinning) {
      this.spinning = true;
      this.spinStartedAt = now;
    }

    this.lastAttemptAt = now;
  }

  public override update(now: number): void {
    super.update(now);

    if (this.spinning && !this.spinHeld && now - this.lastAttemptAt > SPIN_DECAY_MS) this.resetSpin();
  }

  public override reset(): void {
    super.reset();
    this.resetSpin();
  }

  public override spawnProjectiles(context: FireContext): void {
    context.spawn(buildShot(this.stats, applySpread(context.direction, this.stats.spread)));
  }

  private spinElapsed(now: number): number {
    return this.spinStartedAt === null ? 0 : now - this.spinStartedAt;
  }

  private resetSpin(): void {
    this.spinning = false;
    this.spinStartedAt = null;
    this.spinHeld = false;
  }
}
