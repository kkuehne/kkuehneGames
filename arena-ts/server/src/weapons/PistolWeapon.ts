import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, type FireContext } from './BaseWeapon.ts';

/**
 * Pistole - der Allrounder.
 * Ein praeziser Schuss, mittlere Feuerrate, mittlerer Schaden.
 */
export class PistolWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.pistol);
  }

  public override spawnProjectiles(context: FireContext): void {
    context.spawn({
      direction: applySpread(context.direction, this.stats.spread),
      damage: this.stats.damage,
      speed: this.stats.projectileSpeed,
    });
  }
}
