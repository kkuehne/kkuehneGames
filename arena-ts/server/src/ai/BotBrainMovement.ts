import {
  type Vec3Like,
} from '@arena/shared/config/GameConfig';
import type {
  WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import {
  findPath,
} from './Pathfinder.ts';
import { SHOTGUN_RANGE, PATH_TTL_MS, PATH_RETRY_MS, STUCK_TIMEOUT_MS, BotBrain } from './BotBrain.ts';
import type { BrainContext, BotIntent } from './BotBrain.ts';

/**
 * BotBrainMovement - Teil von BotBrain (ausgelagert, gleiche Logik).
 */
export class BotBrainMovement {
  constructor(private readonly brain: BotBrain) {}

  /**
   * Feststecken: will der Bot laufen, kommt aber 450 ms nicht vom Fleck, wird
   * der Pfad verworfen und er springt einmal.
   *
   * Ohne Pfad (Ziel unerreichbar) waehlt er zusaetzlich ein neues Patrol- bzw.
   * Flankenziel. Sonst liefe er endlos gegen dieselbe Mauer - in der offenen
   * Welt mit Festungsmauern und Rampen kommt das sonst staendig vor.
   */
  public applyStuckDetection(context: BrainContext, intent: BotIntent): void {
    const { now, bot } = context;
    const previous = this.brain.lastPos;
    this.brain.lastPos = { x: bot.x, z: bot.z };

    // Wer stehen bleiben will (Zielen, Bauen, TURTLE), steckt nicht fest.
    const wantsToMove = Math.hypot(intent.moveX, intent.moveZ) > 0.15;
    if (!wantsToMove) {
      this.brain.stuckSince = -1;
      return;
    }

    if (!previous) return;

    const moved = Math.hypot(bot.x - previous.x, bot.z - previous.z);
    if (moved >= 0.03) {
      this.brain.stuckSince = -1;
      return;
    }

    if (this.brain.stuckSince < 0) this.brain.stuckSince = now;
    if (now - this.brain.stuckSince < STUCK_TIMEOUT_MS) return;

    this.brain.stuckSince = -1;
    this.brain.unstickCount += 1;
    this.brain.invalidatePath();

    // Quer zur gewuenschten Richtung ausweichen, Seite abwechselnd
    const side = this.brain.unstickCount % 2 === 0 ? 1 : -1;
    this.brain.sidestep = { x: -intent.moveZ * side, z: intent.moveX * side };
    this.brain.sidestepUntil = now + 700;

    // Kein Pfad heisst: der direkte Weg ist zu. Neues Ziel, neue Richtung.
    if (!intent.path || intent.path.length === 0) {
      this.brain.patrolGoal = null;
      this.brain.flankPoint = null;
      this.brain.patrolGoalAt = 0;
    }

    intent.path = null;
    intent.jump = true;
  }

  /**
   * Pfad zum Ziel besorgen - mit Cache.
   *
   * Neu gerechnet wird, wenn kein Pfad da ist, er aelter als 1,5 s ist oder das
   * Ziel mehr als 1 m gewandert ist. Erfolglose Suchen werden 300 ms gesperrt,
   * damit ein unerreichbares Ziel nicht jeden Tick A* ausloest.
   */
  public planPath(context: BrainContext, goal: Vec3Like): Vec3Like[] | null {
    const { nav, bot, now } = context;
    if (!nav) return null;

    const goalMoved =
      !this.brain.pathGoal || Math.hypot(goal.x - this.brain.pathGoal.x, goal.z - this.brain.pathGoal.z) > 1;

    if (this.brain.path && !goalMoved && now - this.brain.pathAt < PATH_TTL_MS) return this.brain.path;
    if (now - this.brain.pathTriedAt < PATH_RETRY_MS) return this.brain.path;

    this.brain.pathTriedAt = now;
    this.brain.pathAt = now;
    this.brain.pathGoal = { x: goal.x, y: goal.y, z: goal.z };
    this.brain.path = findPath(nav, bot, goal);

    return this.brain.path;
  }

  public weaponFor(distance: number): WeaponId {
    if (!Number.isFinite(distance)) return 'pistol';
    return distance < SHOTGUN_RANGE ? 'shotgun' : 'blaster';
  }
}
