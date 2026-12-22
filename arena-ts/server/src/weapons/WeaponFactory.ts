import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import type { BaseWeapon } from './BaseWeapon.ts';
import { BlasterWeapon } from './BlasterWeapon.ts';
import { FlamethrowerWeapon } from './FlamethrowerWeapon.ts';
import { LmgWeapon } from './LmgWeapon.ts';
import { MinigunWeapon } from './MinigunWeapon.ts';
import { PickaxeWeapon } from './PickaxeWeapon.ts';
import { PistolWeapon } from './PistolWeapon.ts';
import { RocketWeapon } from './RocketWeapon.ts';
import { ShotgunWeapon } from './ShotgunWeapon.ts';
import { SniperWeapon } from './SniperWeapon.ts';

/**
 * WeaponFactory - die eine Zuordnung Waffenart -> Klasse.
 *
 * Aus `WeaponInventory` ausgelagert: dort waere die Tabelle nur Ballast, und
 * jede neue Waffe haette die Datei weiter wachsen lassen (AGENTS.md §2/§3).
 * Der `never`-Zweig sorgt dafuer, dass ein vergessener Typ beim Typecheck
 * auffaellt statt im Spiel als Pistole zu erscheinen.
 */
export function createWeapon(id: WeaponId): BaseWeapon {
  switch (id) {
    case 'pickaxe':
      return new PickaxeWeapon();
    case 'shotgun':
      return new ShotgunWeapon();
    case 'blaster':
      return new BlasterWeapon();
    case 'lmg':
      return new LmgWeapon();
    case 'flamethrower':
      return new FlamethrowerWeapon();
    case 'sniper':
      return new SniperWeapon();
    case 'minigun':
      return new MinigunWeapon();
    case 'rocket':
      return new RocketWeapon();
    case 'pistol':
      return new PistolWeapon();
    default: {
      const unhandled: never = id;
      throw new Error(`Unbekannte Waffe: ${String(unhandled)}`);
    }
  }
}
