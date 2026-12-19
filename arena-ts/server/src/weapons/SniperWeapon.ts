import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Scharfschuetze - ein Schuss, viel Wirkung.
 *
 * Sehr schnelles Geschoss mit leichtem Fall (gravityScale 0.5), kaum Streuung
 * und hoher Rueckstoss. Der Zoom laeuft im Client (Shift), der Server kennt nur
 * Schaden und Flugbahn.
 */
export class SniperWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.sniper);
  }

  public override spawnProjectiles(context: FireContext): void {
    context.spawn(buildShot(this.stats, applySpread(context.direction, this.stats.spread)));
  }
}
