import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Pistole - der Allrounder.
 * Ein praeziser Schuss, mittlere Feuerrate, mittlerer Schaden. Leichter
 * Geschossabfall auf weite Distanz.
 */
export class PistolWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.pistol);
  }

  public override spawnProjectiles(context: FireContext): void {
    context.spawn(buildShot(this.stats, applySpread(context.direction, this.stats.spread)));
  }
}
