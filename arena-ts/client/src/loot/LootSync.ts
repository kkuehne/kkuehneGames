import { LOOT } from '@arena/shared/loot/LootTypes';
import type { GameState } from '@arena/shared/schema/GameState';

import { ChestEntity } from '../entities/ChestEntity.ts';
import { LootEntity } from '../entities/LootEntity.ts';

import { readWeaponSlots } from '../core/weaponSlots.ts';

import type { GameApp } from '../core/GameApp.ts';

/**
 * LootSync - Loot, Truhen und Waffen am Boden.
 *
 * Spiegelt das Server-Schema in die Welt (aufhebbare Waffen, Munition, Truhen),
 * zeigt den Interaktions-Hinweis, oeffnet Truhen und legt die eigene Waffe ab.
 * Der Server bleibt autoritativ: hier wird nur angezeigt und angefragt.
 *
 * Aus GameApp ausgelagert: gleiche Logik, gleicher Aufruf pro Frame.
 */
export class LootSync {
  constructor(private readonly app: GameApp) {}

  /** Items aus dem Zustand: erzeugen, animieren, entfernen. */
  public updateLoot(state: GameState, delta: number): void {
    this.app.lootTime += delta;
    const seen = new Set<string>();

    // Volle Slots? Dann bleibt eine Waffe am Boden liegen und das HUD bietet
    // [G] (ablegen) bzw. [E] (tauschen) an.
    const me = state.players.get(this.app.network?.sessionId ?? '');
    const slots = me ? readWeaponSlots(me) : [];
    const full = slots.length > 1 && slots.every((id, index) => index === 0 || id !== null);
    let nearestWeapon: string | null = null;
    let nearestWeaponDistance = LOOT.pickupRadius + 0.6;

    state.loot?.forEach((item, id) => {
      seen.add(id);

      let entity = this.app.lootEntities.get(id);
      if (!entity) {
        entity = new LootEntity(item, this.app.lootEntities.size);
        this.app.scene.add(entity.group);
        this.app.lootEntities.set(id, entity);
      }

      entity.update(delta, this.app.lootTime);

      if (!full || item.kind !== 'weapon') return;
      const distance = Math.hypot(
        item.x - this.app.position.x,
        item.y - (this.app.position.y + 1),
        item.z - this.app.position.z
      );
      if (distance > nearestWeaponDistance) return;

      nearestWeapon = id;
      nearestWeaponDistance = distance;
    });

    this.app.nearestWeaponLootId = nearestWeapon;

    for (const [id, entity] of this.app.lootEntities) {
      if (seen.has(id)) continue;
      entity.dispose();
      this.app.lootEntities.delete(id);
    }
  }

  /** Truhen: Deckel animieren und die naechste fuer [E] finden. */
  public updateChests(state: GameState, delta: number): void {
    const seen = new Set<string>();
    let nearest: string | null = null;
    let nearestDistance: number = LOOT.chestInteractRadius;

    state.chests?.forEach((chest, id) => {
      seen.add(id);

      let entity = this.app.chestEntities.get(id);
      if (!entity) {
        entity = new ChestEntity(chest);
        this.app.scene.add(entity.group);
        this.app.chestEntities.set(id, entity);
        // Truhen stehen fest und werfen Schatten - einmal neu backen reicht
        this.app.shadowDirty = true;
      }

      entity.setOpened(chest.isOpened);
      entity.update(delta);

      if (chest.isOpened) return;

      const dx = chest.x - this.app.position.x;
      const dz = chest.z - this.app.position.z;
      const dy = chest.y + 0.4 - (this.app.position.y + 1);
      const distance = Math.hypot(dx, dy, dz);

      if (distance > nearestDistance) return;
      nearest = id;
      nearestDistance = distance;
    });

    for (const [id, entity] of this.app.chestEntities) {
      if (seen.has(id)) continue;
      entity.dispose();
      this.app.chestEntities.delete(id);
      this.app.shadowDirty = true;
    }

    this.app.nearestChestId = nearest;
  }

  /** E-Taste: Truhe oeffnen oder Waffe mit vollen Slots tauschen. */
  public interact = (): void => {
    this.app.audio.ensure();

    if (!this.app.nearestChestId && !this.app.nearestWeaponLootId) {
      this.app.hud.setStatus('Nichts in Reichweite zum Aufheben');
      return;
    }

    this.app.network?.sendInteract();
  };

  /** G-Taste: die Waffe in der Hand ablegen (Server legt sie vor den Spieler). */
  public dropWeapon = (): void => {
    this.app.audio.ensure();
    this.app.network?.sendDropWeapon();
  };
}
