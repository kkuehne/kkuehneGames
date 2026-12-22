import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, type FireContext, type WeaponDelivery } from './BaseWeapon.ts';

/**
 * Flammenwerfer - Nahkampf-Kegel statt Projektil.
 *
 * Die Waffe selbst erzeugt kein Projektil: sie verwaltet nur Tank, Feuerrate
 * und Nachladen (100 Liter, 80 ms Takt, 2400 ms). Was der Kegel trifft,
 * entscheidet `FlameCombatSystem` mit den Regeln aus
 * `shared/weapons/FlamethrowerConfig.ts` - dort stehen Reichweite (8,5 m),
 * Oeffnungswinkel, Branddauer und die Materialregeln.
 *
 * Aufgelegt bringt beim Flammenwerfer nichts: der Kegel ist ohnehin kurz.
 * Deshalb bleibt die Feuerrate konstant und der Rueckstoss klein.
 */
export class FlamethrowerWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.flamethrower);
  }

  public override get delivery(): WeaponDelivery {
    return 'cone';
  }

  /**
   * Kein Projektil. Der Raum prueft nach `tryFire` den Kegel; ein
   * Projektilschuss wuerde nur einen unsichtbaren Flugkoerper erzeugen.
   */
  public override spawnProjectiles(_context: FireContext): void {
    // absichtlich leer - der Kegel wird vom FlameCombatSystem aufgeloest
  }
}
