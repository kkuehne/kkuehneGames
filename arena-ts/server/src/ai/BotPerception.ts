import { PLAYER, type Vec3Like } from '@arena/shared/config/GameConfig';
import type { PhysicsWorld } from '@arena/shared/physics/PhysicsWorld';
import { isFriendly } from '@arena/shared/teams/TeamConfig';
import { TALL_GRASS } from '@arena/shared/world/WorldGenerator';

import type { Player } from '../schema/GameState.ts';

export type SightBlock = 'none' | 'static' | 'build' | 'grass';

export interface SightReport {
  /** Freie Sicht auf den Zielspieler? */
  visible: boolean;
  /** Was steht im Weg: nichts, eine statische Box oder ein Bauteil */
  block: SightBlock;
  /** Bei block === 'build': welches Bauteil (BuildingPiece-ID) */
  pieceId: string | null;
  /** Trefferpunkt des Strahls (zum gezielten Beschiessen) */
  hitPoint: Vec3Like | null;
  distance: number;
  targetId: string | null;
}

/**
 * BotPerception - Sensorik ueber Rapier-Raycasts.
 *
 * Unterscheidet bewusst drei Faelle: freie Sicht, Blockade durch eine statische
 * Arena-Box (Kiste, Boden) und Blockade durch ein gebautes Bauteil. Nur im letzten
 * Fall lohnt sich BREACH, nur im mittleren Fall FLANK.
 */
export class BotPerception {
  constructor(private readonly physics: PhysicsWorld) {}

  /**
   * Ist dieser Spieler ein Ziel fuer den Bot?
   *
   * Im Teammodus sind Teamkameraden keine Ziele - auch nicht "aus Versehen"
   * ueber die naechste Distanz. Im FFA (`none`) bleibt jeder andere ein Ziel.
   */
  public isTarget(bot: Player, other: Player): boolean {
    return isHostileTarget(bot, other);
  }

  /** Sichtlinie vom Bot (Augenhoehe) zum Zielspieler. */
  public scan(eye: Vec3Like, target: Player, botId: string): SightReport {
    const aim = { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z };
    const delta = { x: aim.x - eye.x, y: aim.y - eye.y, z: aim.z - eye.z };
    const distance = Math.hypot(delta.x, delta.y, delta.z);
    const direction = normalize3(delta);

    // Hohes Gras: ein getarnter Spieler ist nur auf naechster Naehe zu sehen.
    // Das gilt fuer Augen **und** Waffen - der Bot hat kein Ziel, das er
    // anvisieren koennte, solange der Spieler nicht schiesst.
    if (target.concealed === true && distance > TALL_GRASS.sightRange) {
      return {
        visible: false,
        block: 'grass',
        pieceId: null,
        hitPoint: null,
        distance,
        targetId: target.id,
      };
    }

    if (direction.x === 0 && direction.y === 0 && direction.z === 0) {
      return { visible: true, block: 'none', pieceId: null, hitPoint: null, distance, targetId: target.id };
    }

    const hit = this.physics.raycast(eye, direction, distance + 0.6, botId);

    if (!hit) {
      return { visible: true, block: 'none', pieceId: null, hitPoint: null, distance, targetId: target.id };
    }

    if (hit.kind === 'player' && hit.ownerId === target.id) {
      return { visible: true, block: 'none', pieceId: null, hitPoint: null, distance, targetId: target.id };
    }

    const hitPoint = { x: hit.x, y: hit.y, z: hit.z };

    if (hit.kind === 'piece') {
      return {
        visible: false,
        block: 'build',
        pieceId: hit.ownerId,
        hitPoint,
        distance,
        targetId: target.id,
      };
    }

    return {
      visible: false,
      block: 'static',
      pieceId: null,
      hitPoint,
      distance,
      targetId: target.id,
    };
  }

  /** Ist von hier aus freie Sicht auf diesen Punkt? (fuer Flankenpunkte) */
  public hasClearLine(eye: Vec3Like, point: Vec3Like, botId: string): boolean {
    const delta = { x: point.x - eye.x, y: point.y - eye.y, z: point.z - eye.z };
    const distance = Math.hypot(delta.x, delta.y, delta.z);
    if (distance < 0.2) return true;

    const hit = this.physics.raycast(eye, normalize3(delta), distance - 0.2, botId);
    return hit === null;
  }
}

function normalize3(vector: Vec3Like): Vec3Like {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

/**
 * Zielregel der KI: kein Selbstbeschuss, keine Toten, keine Teamkameraden.
 *
 * Als freie Funktion, damit auch der Controller sie ohne Sensorik pruefen
 * kann (die Sensorik braucht dafuer eine Physikwelt).
 */
export function isHostileTarget(bot: Player, other: Player): boolean {
  if (other.id === bot.id || !other.alive) return false;
  return !isFriendly(bot.team, other.team);
}

/**
 * Entdeckungsreichweite fuer ein bestimmtes Ziel.
 *
 * Normal gilt die Sichtweite der Schwierigkeitsstufe. Ein getarnter Spieler
 * im hohen Gras ist dagegen nur auf unter vier Metern zu entdecken - dann
 * steht man praktisch in derselben Lichtung.
 */
export function spottingRange(target: Player, sightRange: number): number {
  return target.concealed === true ? Math.min(sightRange, TALL_GRASS.sightRange) : sightRange;
}

/**
 * Kann dieser Bot das Ziel auf diese Entfernung ueberhaupt entdecken?
 *
 * Die eine Regel fuer Zielwahl (Controller) und Sensorik (Brain): kein
 * Selbstbeschuss, keine Toten, keine Teamkameraden - und kein getarnter
 * Spieler auf mittlere Distanz.
 */
export function canSpot(
  bot: Player,
  target: Player,
  distance: number,
  sightRange: number
): boolean {
  if (!isHostileTarget(bot, target)) return false;
  return distance <= spottingRange(target, sightRange);
}
