import { isProjectileKind } from '@arena/shared/weapons/WeaponTypes';

import { ProjectileEntity } from './ProjectileEntity.ts';
import type { RibbonTrail } from '../effects/RibbonTrail.ts';

import type { GameApp } from '../core/GameApp.ts';

/**
 * ProjectileSync - Geschosse aus dem Serverzustand in die Szene.
 *
 * Legt fuer jedes Schema-Geschoss eine Darstellung an, laesst sie mitfliegen und
 * raeumt verschwundene wieder ab. MG-Salven bekommen eine hellere Leuchtspur
 * (jeder dritte Schuss).
 *
 * Aus GameApp ausgelagert: gleiche Logik, gleicher Aufruf pro Frame.
 */

export class ProjectileSync {
  /** Geschosse in der Szene, nach Schema-Key */
  public readonly projectiles = new Map<string, ProjectileEntity>();

  /** Schusszaehler je Schuetze fuer den hellen MG-Tracer (jeder 3. Schuss) */
  public readonly lmgShotCounters = new Map<string, number>();

  /** 3D-Baender (Tracer, Kondensstreifen) - leben nach dem Projektil weiter */
  public readonly ribbons = new Set<RibbonTrail>();

  constructor(private readonly app: GameApp) {}

  public updateProjectiles(delta: number): void {
    const state = this.app.network?.state;
    if (!state || !state.projectiles) return;

    const seen = new Set<string>();

    state.projectiles.forEach((projectile, key) => {
      seen.add(key);

      let entity = this.projectiles.get(key);
      if (!entity) {
        const kind = isProjectileKind(projectile.kind) ? projectile.kind : 'bullet';
        // MG-Geschosse bekommen eine gold-orange Leuchtspur; jeder dritte
        // Schuss eines Schuetzen ist besonders hell.
        const lmg = projectile.weaponId === 'lmg';
        let bright = false;
        if (lmg) {
          const count = (this.lmgShotCounters.get(projectile.ownerId) ?? 0) + 1;
          this.lmgShotCounters.set(projectile.ownerId, count);
          bright = count % 3 === 0;
        }
        entity = new ProjectileEntity(
          this.app.scene,
          kind,
          projectile.color,
          this.app.camera,
          this.ribbons,
          { lmg, bright }
        );
        // Ohne diesen Schritt haengt die Gruppe in keiner Szene und nur die
        // Leuchtbaender waeren zu sehen (Kugeln/Tracer blieben unsichtbar).
        this.app.scene.add(entity.group);
        this.projectiles.set(key, entity);
      }

      entity.update(
        delta,
        projectile.x,
        projectile.y,
        projectile.z,
        projectile.vx,
        projectile.vy,
        projectile.vz
      );
    });

    for (const [key, entity] of this.projectiles) {
      if (seen.has(key)) continue;
      entity.dispose();
      this.projectiles.delete(key);
    }
  }
}
