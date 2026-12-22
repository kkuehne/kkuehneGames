import type {
  Client,
} from '@colyseus/core';
import {
  isHeavyWeapon,
  updateEndurance,
} from '@arena/shared/movement/Endurance';
import {
  isValidMountSurface,
  isWeaponMounted,
  WEAPON_MOUNT,
  type WallProbe,
} from '@arena/shared/weapons/WeaponMount';
import {
  DEFAULT_WEAPON_ID,
  isWeaponId,
  type WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import {
  Player,
} from '../schema/GameState.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * StanceSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class StanceSystem extends RoomSystem {
  /**
   * Haltung und Ausdauer aller Figuren fortschreiben.
   *
   * Der Server ist die Wahrheit: er misst pro Tick, ob die Waffe an einer
   * Kante auf Brusthoehe aufliegt, und rechnet daraus Ausdauer. Der Client
   * liest `isWeaponMounted` und `endurance` nur aus dem Schema.
   */
  public updateStance(now: number, deltaSeconds: number): void {
    this.state.players.forEach((player) => {
      if (player.isBot || !player.alive) {
        player.isWeaponMounted = false;
        return;
      }

      const inventory = this.inventories.get(player.id);
      const weaponId: WeaponId =
        inventory?.currentId ??
        (isWeaponId(player.currentWeaponId) ? player.currentWeaponId : DEFAULT_WEAPON_ID);
      const zoomed = this.inputZoom.get(player.id) === true;
      player.isWeaponMounted = this.isMountedFor(player, weaponId, zoomed);

      const supported = player.isProne || player.isWeaponMounted;
      const heavy = isHeavyWeapon(weaponId);
      const lastHeavy = this.lastHeavyShotAt.get(player.id) ?? 0;

      player.endurance = updateEndurance(player.endurance, deltaSeconds, {
        sprinting: this.inputSprinting.get(player.id) === true && !player.isProne,
        firingHeavy: heavy && now - lastHeavy <= 260,
        zoomingHeavy: heavy && zoomed,
        supported,
      });
    });
  }

  /**
   * Liegt die Waffe an einer Kante auf Brusthoehe? (Sniper/LMG)
   *
   * Ein kurzer Strahl vor der Brust misst Entfernung und Hoehe; die Regel
   * selbst steht in `shared/weapons/WeaponMount.ts`. Im Liegen braucht es
   * keinen Strahl - der Boden ist die Auflage.
   */
  public isMountedFor(player: Player, weaponId: WeaponId, zoomed: boolean): boolean {
    if (player.isProne) {
      return isWeaponMounted({ weaponId, prone: true, zoomed });
    }
    if (!zoomed) return false;

    return isWeaponMounted({
      weaponId,
      prone: false,
      zoomed,
      probe: this.probeMountSurface(player),
    });
  }

  /** Strahl vor der Brust: was steht in Reichweite, und in welcher Hoehe? */
  public probeMountSurface(player: Player): WallProbe | null {
    const physics = this.physics;
    if (!physics) return null;

    // Blickrichtung bei yaw 0 ist -Z (wie im Client).
    const direction = { x: -Math.sin(player.ry), y: 0, z: -Math.cos(player.ry) };
    let best: WallProbe | null = null;

    for (const height of WEAPON_MOUNT.probeHeights) {
      const origin = { x: player.x, y: player.y + height, z: player.z };
      const hit = physics.raycast(origin, direction, WEAPON_MOUNT.maxWallDistance, player.id);
      if (!hit) continue;

      const probe: WallProbe = {
        kind: hit.kind,
        distance: hit.distance,
        height: hit.y - player.y,
      };
      if (!isValidMountSurface(probe)) continue;
      if (!best || probe.distance < best.distance) best = probe;
    }

    return best;
  }
}
