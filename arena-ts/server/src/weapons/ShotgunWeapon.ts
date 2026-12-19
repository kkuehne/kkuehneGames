import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, type FireContext } from './BaseWeapon.ts';

/**
 * Schrotflinte - Nahkampf.
 * Fuenf Projektile mit breiter Streuung. Jedes einzelne macht weniger Schaden,
 * zusammen auf kurze Distanz dafuer deutlich mehr. Langsame Feuerrate.
 */
export class ShotgunWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.shotgun);
  }

  public override spawnProjectiles(context: FireContext): void {
    for (let index = 0; index < this.stats.projectilesPerShot; index += 1) {
      context.spawn({
        direction: applySpread(context.direction, this.stats.spread),
        damage: this.stats.damage,
        speed: this.stats.projectileSpeed,
      });
    }
  }
}
