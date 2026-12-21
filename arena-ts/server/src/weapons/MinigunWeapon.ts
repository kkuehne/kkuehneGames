import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';
import { WEAPON_MOUNT } from '@arena/shared/weapons/WeaponMount';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/** So lange nach dem letzten Schussversuch laeuft das Laufbuendel noch nach. */
const SPIN_DECAY_MS = 280;
/** Hitze pro Schuss: 1 / 0.04 = 25 Schuesse bis zur Ueberhitzung (~1,6 s). */
const HEAT_PER_SHOT = 0.04;
/** Abkuehlung pro Sekunde, wenn nicht geschossen wird. */
const COOL_PER_SECOND = 0.15;
/** Sperrzeit nach dem Ueberhitzen. */
const OVERHEAT_MS = 2500;

/**
 * Minigun - Anlaufzeit, Trommelfeuer und Ueberhitzung.
 *
 * Beim ersten Schussversuch beginnt das Laufbuendel zu drehen. Erst nach
 * `spinUpMs` (450 ms) faellt der erste Schuss; waehrend der Anlaufzeit wird
 * keine Munition verbraucht. Jeder Schuss heizt die Laeufe: Bei 100 % sperrt
 * eine 2,5-sekuendige Ueberhitzung den Abzug, danach kuehlt die Waffe auf 0 ab.
 * Bleibt der Abzug laenger als 280 ms los, faellt die Drehzahl zurueck.
 */
export class MinigunWeapon extends BaseWeapon {
  private spinning = false;
  /** null = kein Anlauf. 0 waere ein gueltiger Zeitstempel, deshalb null. */
  private spinStartedAt: number | null = null;
  /** Rechtsklick-Vorwaermen aktiv (ohne Schuss) */
  private spinHeld = false;

  private heatValue = 0;
  private overheated = false;
  private overheatedUntil = 0;
  private lastUpdateAt = 0;

  constructor() {
    super(WEAPONS.minigun);
  }

  public override get heat(): number {
    return this.heatValue;
  }

  public override get isOverheated(): boolean {
    return this.overheated;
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
    if (this.overheated) return false;

    if (!this.spinning) {
      this.spinning = true;
      this.spinStartedAt = now;
    }

    this.lastAttemptAt = now;

    if (this.spinElapsed(now) < this.stats.spinUpMs) return false;

    // Kurz vor dem Limit: der naechste Schuss loest die Ueberhitzung aus
    if (this.heatValue >= 1 - 1e-9) {
      this.triggerOverheat(now);
      return false;
    }

    const fired = super.tryFire(now, context);

    if (fired) {
      this.heatValue = Math.min(1, this.heatValue + HEAT_PER_SHOT);
      if (this.heatValue >= 1 - 1e-9) this.triggerOverheat(now);
    }

    return fired;
  }

  /**
   * Vorwaermen per Shift: startet den Anlauf, ohne Munition zu kosten.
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

    const deltaSeconds = this.lastUpdateAt > 0 ? Math.max(0, (now - this.lastUpdateAt) / 1000) : 0;
    this.lastUpdateAt = now;

    if (this.overheated) {
      if (now >= this.overheatedUntil) {
        // Abkuehlphase vorbei: Waffe ist wieder einsatzbereit
        this.overheated = false;
        this.heatValue = 0;
      }
    } else if (deltaSeconds > 0) {
      this.heatValue = Math.max(0, this.heatValue - COOL_PER_SECOND * deltaSeconds);
    }

    if (this.spinning && !this.spinHeld && now - this.lastAttemptAt > SPIN_DECAY_MS) this.resetSpin();
  }

  public override reset(): void {
    super.reset();
    this.resetSpin();
    this.heatValue = 0;
    this.overheated = false;
    this.overheatedUntil = 0;
    this.lastUpdateAt = 0;
  }

  public override spawnProjectiles(context: FireContext): void {
    const spread =
      context.exhausted === true
        ? this.stats.spread * WEAPON_MOUNT.exhaustedSpreadMultiplier
        : this.stats.spread;
    context.spawn(buildShot(this.stats, applySpread(context.direction, spread)));
  }

  private triggerOverheat(now: number): void {
    this.overheated = true;
    this.overheatedUntil = now + OVERHEAT_MS;
    this.heatValue = 1;
    this.resetSpin();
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
