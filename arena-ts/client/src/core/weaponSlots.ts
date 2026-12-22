import type { Player } from '@arena/shared/schema/GameState';
import { isWeaponId, type WeaponId } from '@arena/shared/weapons/WeaponTypes';

/**
 * Slot-Liste aus dem Schema lesen (leere Slots als `null`).
 *
 * Der Server haelt fuenf Slots; Index 0 startet mit der Spitzhacke. Was hier steht,
 * zeigt das HUD - doppelte Waffen erscheinen als zwei Slots.
 *
 * Reine Lesefunktion ohne Spielzustand: HUD (GameApp), Waffen-Ansicht
 * (WeaponViewSync) und Tests koennen sie ohne Klasseninstanz nutzen.
 */
export function readWeaponSlots(player: Player): Array<WeaponId | null> {
  const slots: Array<WeaponId | null> = [];
  const source = player.weapons;
  if (!source) return slots;

  for (let index = 0; index < source.length; index += 1) {
    const id = source[index]?.weaponId;
    slots.push(isWeaponId(id) ? id : null);
  }
  return slots;
}
