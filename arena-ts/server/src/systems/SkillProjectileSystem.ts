import { PLAYER } from '@arena/shared/config/GameConfig';
import type { Player } from '@arena/shared/schema/GameState';
import {
  SKILL_SHURIKEN_WEAPON_ID,
  type SkillDefinition,
} from '@arena/shared/customization/SkinConfig';

import { Projectile } from '../schema/GameState.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * SkillProjectileSystem - Projektile der Spezialangriffe.
 *
 * Aus SkillSystem ausgelagert (reines Refactoring, gleiche Logik).
 */
export class SkillProjectileSystem extends RoomSystem {
  /**
   * Eigenes Projektil fuer einen Spezialangriff.
   *
   * Kein Waffenpfad: die Shuriken haben keine Munition, keinen Schadensabfall
   * und keine Schwerkraft. `pierce: 1` laesst sie durch eine Holzwand fliegen
   * (60 % Restenergie, wie bei jedem Durchschlag).
   */
  public spawnSkillProjectile(
    player: Player,
    direction: { x: number; y: number; z: number },
    skill: SkillDefinition
  ): void {
    this.lastShotAt.set(player.id, Date.now());

    const projectile = new Projectile();
    projectile.ownerId = player.id;
    projectile.weaponId = SKILL_SHURIKEN_WEAPON_ID;
    projectile.color = player.color;
    projectile.damage = skill.damage;
    projectile.x = player.x;
    projectile.y = player.y + PLAYER.eyeHeight * 0.9;
    projectile.z = player.z;
    projectile.vx = direction.x * skill.projectileSpeed;
    projectile.vy = direction.y * skill.projectileSpeed;
    projectile.vz = direction.z * skill.projectileSpeed;
    projectile.kind = 'shuriken';
    projectile.gravityScale = 0;
    projectile.acceleration = 0;
    projectile.maxSpeed = skill.projectileSpeed;
    projectile.damageFalloffStart = 0;
    projectile.damageFalloffEnd = 0;
    projectile.damageFalloffMin = 1;
    projectile.distance = 0;
    projectile.explosionRadius = 0;
    projectile.pierce = 1;
    projectile.bornAt = Date.now();

    this.state.projectiles.set(String(this.nextProjectileId), projectile);
    this.nextProjectileId += 1;
  }
}
