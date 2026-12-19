import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Blaster - Schnellfeuer.
 * Sehr kurze Pause zwischen den Schuessen, dafuer wenig Schaden pro Treffer.
 * Die Energiekugel fliegt gerade (keine Schwerkraft) und verliert keinen Schaden.
 */
export class BlasterWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.blaster);
  }

  public override spawnProjectiles(context: FireContext): void {
    context.spawn(buildShot(this.stats, applySpread(context.direction, this.stats.spread)));
  }
}
