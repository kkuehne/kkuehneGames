import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';
import { WEAPON_MOUNT } from '@arena/shared/weapons/WeaponMount';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Maschinengewehr (LMG) - Dauerfeuer ohne Anlauf.
 *
 * Anders als die Minigun dreht hier nichts hoch: der erste Schuss faellt
 * sofort, danach laeuft der Gurt im 145-ms-Takt (etwa 6,9 Schuss/s). Das
 * 50-Schuss-Magazin ist nach gut sieben Sekunden leer, das Nachladen dauert
 * 2,6 s - Dauerfeuer will also geplant sein.
 *
 * Aufgelegt (liegend oder Zweibein an einer Kante) ist das MG deutlich
 * beherrschbarer: -65 % Rueckstoss (Client), -70 % Streuung und +15 %
 * Feuerrate.
 */
export class LmgWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.lmg);
  }

  public override spawnProjectiles(context: FireContext): void {
    const supported = context.mounted === true || context.prone === true;
    let spread = supported ? this.stats.spread * WEAPON_MOUNT.spreadMultiplier : this.stats.spread;
    if (!supported && context.exhausted === true) {
      spread *= WEAPON_MOUNT.exhaustedSpreadMultiplier;
    }

    context.spawn(buildShot(this.stats, applySpread(context.direction, spread)));
  }

  /** Aufgelegt feuert der Gurt 15 % schneller (kuerzere Pause zwischen Schuessen). */
  protected override fireCooldownMs(context: FireContext): number {
    const supported = context.mounted === true || context.prone === true;
    if (!supported) return this.stats.fireRateMs;
    return this.stats.fireRateMs / (1 + WEAPON_MOUNT.fireRateBonus);
  }
}
