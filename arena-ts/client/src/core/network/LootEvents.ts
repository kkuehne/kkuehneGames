import { getWeaponStats } from '@arena/shared/weapons/WeaponTypes';
import { rarityStyle, type LootRarity } from '@arena/shared/loot/LootTypes';

import type {
  AbilityDeniedMessage,
  AbilityUsedMessage,
  LootPickedMessage,
  TeamPackPickedMessage,
  WeaponDropDeniedMessage,
  WeaponDroppedMessage,
  WeaponLockedMessage,
  WeaponSwappedMessage,
} from './NetworkMessages.ts';

import type { GameApp } from '../GameApp.ts';

/**
 * LootEvents - Loot, Truhen, Waffen aufnehmen/ablegen/tauschen und die Rucksack-Faehigkeiten.
 *
 * Aus GameApp.hookRoom ausgelagert: gleiche Logik (Rumpf zeichengenau verschoben), die
 * Handler haengen weiterhin am Raum-Objekt im NetworkManager.
 */
export class LootEvents {
  constructor(private readonly app: GameApp) {}

  // Loot aufgehoben: Benachrichtigung und Ton
  public onLootPicked(message: LootPickedMessage): void {
    const style = rarityStyle((message.rarity as LootRarity) ?? 'common');
    this.app.audio.pickup((message.rarity as LootRarity) ?? 'common');

    if (message.playerId === this.app.network?.sessionId) {
      this.app.hud.showPickup(message.label, style.css);
      this.app.hud.setStatus(`${message.label} aufgenommen`);
    }
  }

  public onChestOpened(): void {
    this.app.audio.chestOpen();
  }

  public onWeaponLocked(message: WeaponLockedMessage): void {
    this.app.hud.setStatus(
      `${getWeaponStats(message.weaponId).name}: nicht freigeschaltet - Loot-Kiste öffnen`
    );
  }

  // [G] Waffe ablegen: Bestaetigung und Ton
  public onWeaponDropped(message: WeaponDroppedMessage): void {
    this.app.audio.pickup('common');
    this.app.hud.showPickup(
      `${getWeaponStats(message.weaponId).name} abgelegt`,
      '#9ca3af'
    );
    this.app.hud.setStatus(`Waffe abgelegt (${message.ammo} Schuss im Magazin)`);
  }

  public onWeaponDropDenied(message: WeaponDropDeniedMessage): void {
    this.app.hud.setStatus('Die Spitzhacke bleibt im Gepäck');
  }

  // [E] an einer Waffe mit vollen Slots: getauscht
  public onWeaponSwapped(message: WeaponSwappedMessage): void {
    this.app.audio.pickup('rare');
    this.app.hud.showPickup(
      `${getWeaponStats(message.weaponId).name} getauscht`,
      '#38bdf8'
    );
  }

  public onTeamPackPicked(message: TeamPackPickedMessage): void {
    if (message.playerId !== this.app.network?.sessionId) return;
    this.app.hud.showPickup(message.label, message.kind === 'ammo' ? '#ffb347' : '#7dff9a');
    this.app.hud.setStatus(`${message.label} aufgenommen`);
  }

  public onAbilityUsed(message: AbilityUsedMessage): void {
    if (message.id !== this.app.network?.sessionId) return;
    this.app.hud.setStatus(`${message.label} eingesetzt`);
  }

  public onAbilityDenied(message: AbilityDeniedMessage): void {
    if (message.reason === 'cooldown') {
      const seconds = Math.ceil((message.remainingMs ?? 0) / 1000);
      this.app.hud.setStatus(`Rucksack-Faehigkeit bereit in ${seconds} s`);
    } else {
      this.app.hud.setStatus(`${message.label ?? 'Dieser Rucksack'}: nur passiv - Leertaste im Fall`);
    }
  }
}
