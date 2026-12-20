import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, type FireContext } from './BaseWeapon.ts';

/**
 * PickaxeWeapon - unendliche Nahkampf-Basiswaffe.
 *
 * Sie erzeugt bewusst kein Projektil: der Raum castet nach dem Schuss einen
 * kurzen Strahl (2,6 m) und wendet 35 Spieler- bzw. 60 Strukturschaden an.
 * Munition und Nachladen sind fest aus - die Waffe ist immer einsatzbereit.
 */
export class PickaxeWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.pickaxe);
  }

  public override spawnProjectiles(_context: FireContext): void {
    // Kein Projektil - der Treffer kommt aus dem Nahkampf-Raycast im Raum.
  }
}
