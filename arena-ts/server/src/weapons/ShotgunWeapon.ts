import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Schrotflinte - kompromisslose Nahkampfwaffe.
 *
 * Zwoelf Schuhe pro Schuss mit 12 Schaden: eine volle Garbe macht 144 Schaden
 * und toetet unter 5 m sofort. Dafuer faellt der Schaden steil ab (ab 5 m linear,
 * ab 16 m nur noch 15 % = 1,8 pro Schuss) und die Feuerrate ist mit 900 ms
 * traege. Der Traeger laeuft 6 % schneller, damit er den Nahkampf erzwingen kann.
 * Kein Durchschlag: eine gebaute Wand stoppt die Garbe und schuetzt dahinter.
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
