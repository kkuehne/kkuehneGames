import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Schrotflinte - Nahkampf.
 * Fuenf Schuhe mit breiter Streuung. Jedes einzelne macht weniger Schaden,
 * zusammen auf kurze Distanz dafuer deutlich mehr. Ab 10 m faellt der Schaden
 * pro Schrot massiv ab, ab 22 m bleibt fast nichts uebrig.
 */
export class ShotgunWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.shotgun);
  }

  public override spawnProjectiles(context: FireContext): void {
    for (let index = 0; index < this.stats.projectilesPerShot; index += 1) {
      context.spawn(buildShot(this.stats, applySpread(context.direction, this.stats.spread)));
    }
  }
}
