import type {
  Client,
} from '@colyseus/core';
import {
  pieceBounds,
} from '@arena/shared/building/BuildingMath';
import {
  type SkillDefinition,
} from '@arena/shared/customization/SkinConfig';
import {
  Player,
} from '../schema/GameState.ts';
import {
  distanceToBounds,
  traceShot,
} from '../projectiles/ProjectilePhysics.ts';
import {
  structureDamageFor,
} from '../skills/CharacterSkillSystem.ts';
import { CharacterSkillMessage } from './RoomContracts.ts';
import { RoomSystem } from './RoomSystem.ts';

/**
 * SkillLaserSystem - aus GameRoom ausgelagert (reines Refactoring, gleiche Logik).
 */
export class SkillLaserSystem extends RoomSystem {
  /** Blickrichtung des Lasers aus der Client-Meldung (sonst Blickachse). */
  public laserDirection(
    player: Player,
    message: CharacterSkillMessage
  ): { x: number; y: number; z: number } {
    const dx = message.dx ?? 0;
    const dy = message.dy ?? 0;
    const dz = message.dz ?? 0;
    const length = Math.hypot(dx, dy, dz);
    if (Number.isFinite(length) && length > 1e-4) {
      return { x: dx / length, y: dy / length, z: dz / length };
    }
    // yaw 0 = -Z (Spielkonvention)
    return { x: -Math.sin(player.ry), y: 0, z: -Math.cos(player.ry) };
  }

  /**
   * Strahl mit Durchschlag durch Figuren und Bauteile.
   *
   * `traceShot` stoppt an der ersten Figur - der EMP-Laser soll aber durch das
   * ganze Team schneiden. Deshalb setzt dieser Strahl hinter jedem Treffer neu
   * an (0,8 m hinter Figuren, 0,45 m hinter Bauteilen).
   */
  public traceLaser(
    ownerId: string,
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    range: number
  ): {
    hits: Array<{ kind: string; ownerId: string | null; x: number; y: number; z: number }>;
    end: { x: number; y: number; z: number };
  } {
    const hits: Array<{ kind: string; ownerId: string | null; x: number; y: number; z: number }> = [];
    const end = {
      x: origin.x + direction.x * range,
      y: origin.y + direction.y * range,
      z: origin.z + direction.z * range,
    };
    if (!this.physics) return { hits, end };

    let point = { x: origin.x, y: origin.y, z: origin.z };
    let remaining = range;

    for (let step = 0; step < 32 && remaining > 0.05; step += 1) {
      const hit = this.physics.raycast(point, direction, remaining, ownerId);
      if (!hit) break;

      hits.push({ kind: hit.kind, ownerId: hit.ownerId, x: hit.x, y: hit.y, z: hit.z });
      end.x = hit.x;
      end.y = hit.y;
      end.z = hit.z;

      // Boden und Arena-Raender schlucken den Rest
      if (hit.kind !== 'player' && hit.kind !== 'piece') break;

      const offset = hit.kind === 'player' ? 0.8 : 0.45;
      remaining -= hit.distance + offset;
      point = {
        x: hit.x + direction.x * offset,
        y: hit.y + direction.y * offset,
        z: hit.z + direction.z * offset,
      };
    }

    return { hits, end };
  }

  /**
   * Strukturschaden im Radius (Bodenschlag, Luftschlag).
   *
   * Waende nehmen vollen Schaden, Boeden und Rampen die Haelfte - sonst
   * reisst der Panzer seinem Team den Boden unter den Fuessen weg.
   */
  public damageStructuresInRadius(
    origin: { x: number; y: number; z: number },
    radius: number,
    skill: SkillDefinition,
    byId: string
  ): string[] {
    if (skill.structureDamage <= 0) return [];

    const affected: string[] = [];
    for (const piece of [...this.building.all]) {
      const bounds = pieceBounds(piece, piece.config);
      if (distanceToBounds(bounds, origin) > radius) continue;

      const amount = structureDamageFor(skill, piece.type);
      if (amount <= 0) continue;

      this.room.destruction.damagePieceById(piece.id, amount, byId);
      affected.push(piece.id);
    }

    return affected;
  }
}
