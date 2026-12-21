import { WEAPON_SLOT_COUNT } from '@arena/shared/weapons/WeaponTypes';

import { WeaponSlot, type Player } from '../schema/GameState.ts';
import type { WeaponInventory } from './WeaponInventory.ts';

/**
 * Slot-Liste eines Spielers ins Schema schreiben.
 *
 * Der Client liest daraus das HUD (Tasten 1-5) und die Figur in der Hand.
 * Die Laenge ist fest (`WEAPON_SLOT_COUNT`); fehlende Slots werden angelegt,
 * ueberzaehlige entfernt. `weaponMask` folgt den getragenen Waffen, damit
 * aeltere Anzeigen (Graustufen, Truhen-Pruefungen) weiter stimmen.
 *
 * Wird von `GameRoom` (Menschen) und `BotController` (Bots) aufgerufen.
 */
export function writeWeaponSlots(player: Player, inventory: WeaponInventory): void {
  while (player.weapons.length < WEAPON_SLOT_COUNT) {
    player.weapons.push(new WeaponSlot());
  }
  while (player.weapons.length > WEAPON_SLOT_COUNT) {
    player.weapons.splice(player.weapons.length - 1, 1);
  }

  for (let index = 0; index < WEAPON_SLOT_COUNT; index += 1) {
    const slot = player.weapons[index];
    if (!slot) continue;
    const id = inventory.slotId(index) ?? '';
    if (slot.weaponId !== id) slot.weaponId = id;
  }

  player.activeSlot = inventory.activeSlot;
  player.weaponMask = inventory.mask;
}
