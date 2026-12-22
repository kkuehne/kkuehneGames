import {
  PLAYER,
} from '@arena/shared/config/GameConfig';
import {
  Player,
} from '../schema/GameState.ts';
import {
  writeWeaponSlots,
} from '../weapons/weaponSchema.ts';
import {
  type BotIntent,
} from './BotBrain.ts';
import { SHOTGUN_READY_DELAY_MS, normalize3, BotController } from './BotController.ts';
import type { BotWorld } from './BotController.ts';

/**
 * BotWeapons - Teil von BotController (ausgelagert, gleiche Logik).
 */
export class BotWeapons {
  constructor(private readonly controller: BotController) {}

  public applyWeapon(intent: BotIntent, now: number): void {
    if (this.controller.inventory.currentId === intent.weaponId) return;
    this.controller.inventory.switchTo(intent.weaponId, now);

    // Ein Schrot-One-Shot soll sich nicht wie ein Aimbot anfuehlen
    if (intent.weaponId === 'shotgun') this.controller.readyAt = now + SHOTGUN_READY_DELAY_MS;
  }

  public tryShoot(now: number, intent: BotIntent, target: Player | null, world: BotWorld): void {
    if (!intent.shoot || !intent.aimAt) return;
    if (now - this.controller.targetSince < this.controller.difficulty.reactionMs) return;
    if (now < this.controller.readyAt) return;

    const distance = target
      ? Math.hypot(target.x - this.controller.player.x, target.z - this.controller.player.z)
      : 0;

    // Bauteile duerfen auch ausserhalb der Zielreichweite beschossen werden
    const breaching = this.controller.brain.state === 'BREACH';
    if (!breaching && distance > this.controller.difficulty.shootRange) return;

    // Streuung: kleine Abweichung auf die geglaettete Zielrichtung
    const error = this.controller.difficulty.aimError;
    const direction = normalize3({
      x: this.controller.aim.x + (Math.random() - 0.5) * 2 * error,
      y: this.controller.aim.y + (Math.random() - 0.5) * 2 * error,
      z: this.controller.aim.z + (Math.random() - 0.5) * 2 * error,
    });

    this.controller.inventory.tryFire(now, {
      origin: {
        x: this.controller.player.x,
        y: this.controller.player.y + PLAYER.eyeHeight,
        z: this.controller.player.z,
      },
      direction,
      ownerId: this.controller.player.id,
      color: this.controller.player.color,
      spawn: (shot) => world.spawnProjectile(this.controller.player.id, this.controller.player, shot),
    });
  }

  public syncWeaponSchema(): void {
    writeWeaponSlots(this.controller.player, this.controller.inventory);
    this.controller.player.currentWeaponId = this.controller.inventory.currentId;
    this.controller.player.ammo = this.controller.inventory.ammo;
    this.controller.player.isReloading = this.controller.inventory.isReloading;
    this.controller.player.reloadEndsAt = this.controller.inventory.reloadFinishedAt;
  }
}
