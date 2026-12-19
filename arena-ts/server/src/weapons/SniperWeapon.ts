import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Scharfschuetze - ein Schuss, ein Abschuss.
 *
 * 105 Schaden toeten mit einem Treffer. Dafuer ist die Waffe nur im Zielfernrohr
 * praezise: ohne Scope streut sie mit `hipfireSpread` (0,045 rad) und trifft auf
 * 20 m nicht mehr zuverlaessig. Den Zoom-Zustand schickt der Client mit dem
 * Schuss mit.
 *
 * Sehr schnelles Geschoss mit leichtem Fall, kaum Streuung im Scope und hoher
 * Rueckstoss.
 */
export class SniperWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.sniper);
  }

  public override spawnProjectiles(context: FireContext): void {
    const scoped = context.zoom === true;
    const spread = scoped
      ? this.stats.spread
      : this.stats.hipfireSpread > 0
        ? this.stats.hipfireSpread
        : this.stats.spread;

    context.spawn(buildShot(this.stats, applySpread(context.direction, spread)));
  }
}
