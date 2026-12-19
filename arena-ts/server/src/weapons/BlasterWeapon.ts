import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, type FireContext } from './BaseWeapon.ts';

/**
 * Blaster - Schnellfeuer.
 * Sehr kurze Pause zwischen den Schuessen, dafuer wenig Schaden pro Treffer und
 * schnelle Projektile. Grosse Magazine, damit man lange draufhalten kann.
 */
export class BlasterWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.blaster);
  }

  public override spawnProjectiles(context: FireContext): void {
    context.spawn({
      direction: applySpread(context.direction, this.stats.spread),
      damage: this.stats.damage,
      speed: this.stats.projectileSpeed,
    });
  }
}
