import { applySpread } from '@arena/shared/utils/ArenaMath';
import { WEAPONS } from '@arena/shared/weapons/WeaponTypes';

import { BaseWeapon, buildShot, type FireContext } from './BaseWeapon.ts';

/**
 * Maschinengewehr (LMG) - Dauerfeuer ohne Anlauf.
 *
 * Anders als die Minigun dreht hier nichts hoch: der erste Schuss faellt
 * sofort, danach laeuft der Gurt im 145-ms-Takt (etwa 6,9 Schuss/s). Das
 * 50-Schuss-Magazin ist nach gut sieben Sekunden leer, das Nachladen dauert
 * 2,6 s - Dauerfeuer will also geplant sein. Genau das ist der Unterschied zur
 * Minigun (Anlauf + Ueberhitzung) und zum Blaster (kleines Magazin).
 */
export class LmgWeapon extends BaseWeapon {
  constructor() {
    super(WEAPONS.lmg);
  }

  public override spawnProjectiles(context: FireContext): void {
    context.spawn(buildShot(this.stats, applySpread(context.direction, this.stats.spread)));
  }
}
