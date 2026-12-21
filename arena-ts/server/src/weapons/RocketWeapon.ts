import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';
import { WEAPON_MOUNT } from '@arena/shared/weapons/WeaponMount';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Raketenwerfer - langsamer Start, dann Durchzug.
 *
 * Das Projektil verlaesst den Lauf mit 18 Einheiten/s und beschleunigt mit
 * 42 Einheiten/s² bis 52. Beim Aufschlag explodiert es (Radius kommt aus den
 * WeaponStats); die Druckwelle rechnet der Raum.
 */
export class RocketWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.rocket);
  }

  public override spawnProjectiles(context: FireContext): void {
    const spread =
      context.exhausted === true
        ? this.stats.spread * WEAPON_MOUNT.exhaustedSpreadMultiplier
        : this.stats.spread;
    context.spawn(buildShot(this.stats, applySpread(context.direction, spread)));
  }
}
