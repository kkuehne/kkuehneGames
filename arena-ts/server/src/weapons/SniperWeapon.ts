import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';
import { WEAPON_MOUNT } from '@arena/shared/weapons/WeaponMount';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Scharfschuetze - ein Schuss, ein Abschuss.
 *
 * Aufgelegt (Zweibein auf einer Kante oder im Liegen) trifft sie mit 105
 * Schaden toetlich und streut nur minimal. Freihaendig ist sie deutlich
 * schwaecher: 65 Schaden, im Scope mehr Streuung und ein spuerbares
 * Scope-Schwanken im Client. Den Zoom-Zustand schickt der Client mit dem
 * Schuss mit; ob die Waffe aufliegt, entscheidet der Raum.
 */
export class SniperWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.sniper);
  }

  public override spawnProjectiles(context: FireContext): void {
    const supported = context.mounted === true || context.prone === true;
    const scoped = context.zoom === true;

    let spread = this.stats.spread;
    if (!supported) {
      spread = scoped
        ? WEAPON_MOUNT.sniperUnsupportedSpread
        : this.stats.hipfireSpread > 0
          ? this.stats.hipfireSpread
          : this.stats.spread;
      if (context.exhausted === true) spread *= WEAPON_MOUNT.exhaustedSpreadMultiplier;
    }

    const damage = supported
      ? WEAPON_MOUNT.sniperSupportedDamage
      : WEAPON_MOUNT.sniperUnsupportedDamage;

    context.spawn(buildShot(this.stats, applySpread(context.direction, spread), damage));
  }
}
