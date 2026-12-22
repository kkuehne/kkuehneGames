import {
  PLAYER,
  type Vec3Like,
} from '@arena/shared/config/GameConfig';
import type {
  Player,
} from '../schema/GameState.ts';
import {
  createTurtleBox,
} from './BuildBlueprints.ts';
import {
  type SightReport,
} from './BotPerception.ts';
import { SHOTGUN_RANGE, IDEAL_MIN, IDEAL_MAX, FLANK_TIMEOUT_MS, TURTLE_HOLD_MS, PATROL_GOAL_MS, GOAL_LIMIT, pickPatrolGoal, pathDirection, normalize2, BotBrain } from './BotBrain.ts';
import type { BrainContext, BotIntent } from './BotBrain.ts';

/**
 * BotBrainAssault - Teil von BotBrain (ausgelagert, gleiche Logik).
 */
export class BotBrainAssault {
  constructor(private readonly brain: BotBrain) {}

  // --- Zustaende ---------------------------------------------------------
  public thinkPatrol(context: BrainContext): BotIntent {
    const { bot, now } = context;

    const reached =
      this.brain.patrolGoal !== null &&
      Math.hypot(this.brain.patrolGoal.x - bot.x, this.brain.patrolGoal.z - bot.z) < 1.5;
    const expired = now - this.brain.patrolGoalAt > PATROL_GOAL_MS;

    if (!this.brain.patrolGoal || reached || expired) {
      this.brain.patrolGoal = pickPatrolGoal(bot);
      this.brain.patrolGoalAt = now;
    }

    const goal = this.brain.patrolGoal;
    const path = this.brain.botBrainMovement.planPath(context, goal);
    const direction = pathDirection(path, bot, goal);

    return {
      moveX: direction.x,
      moveZ: direction.z,
      jump: false,
      aimAt: null,
      shoot: false,
      weaponId: 'pistol',
      path,
    };
  }

  public thinkEngage(context: BrainContext, report: SightReport | null): BotIntent {
    const { bot, target, now, deltaSeconds } = context;
    if (!target) return this.thinkPatrol(context);

    const distance = report?.distance ?? Math.hypot(target.x - bot.x, target.z - bot.z);
    const toTarget = normalize2(target.x - bot.x, target.z - bot.z);

    // ideale Distanz halten, seitlich laufen
    const approach = distance > IDEAL_MAX ? 1 : distance < IDEAL_MIN ? -1 : 0;
    const strafeSign = Math.sin(now / 700 + bot.x * 0.5) >= 0 ? 1 : -1;
    const strafe = 0.85;

    const move = normalize2(
      toTarget.x * approach + -toTarget.z * strafe * strafeSign,
      toTarget.z * approach + toTarget.x * strafe * strafeSign
    );

    // gelegentlich springen, damit man schwerer zu treffen ist
    let jump = false;
    if (now >= this.brain.nextJumpAt && distance < IDEAL_MAX + 6) {
      jump = true;
      this.brain.nextJumpAt = now + 1600 + Math.random() * 1800;
    }
    void deltaSeconds;

    return {
      moveX: move.x,
      moveZ: move.z,
      jump,
      aimAt: { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z },
      shoot: true,
      weaponId: this.brain.botBrainMovement.weaponFor(distance),
      path: null,
    };
  }

  public thinkBreach(context: BrainContext, report: SightReport | null): BotIntent {
    const { bot, target } = context;
    if (!target || !report || report.visible) return this.thinkEngage(context, report);

    const piecePoint = report.hitPoint;

    if (report.block !== 'build' || !piecePoint) {
      return this.thinkFlank(context, report);
    }

    // Freundliche Deckung: nicht draufschiessen, sondern umlaufen
    if (this.brain.isFriendlyCover(context, report)) return this.thinkFlank(context, report);

    // naeher heran, damit die Schuesse sicher treffen, aber gezielt auf das Bauteil
    const toPoint = normalize2(piecePoint.x - bot.x, piecePoint.z - bot.z);
    const distance = Math.hypot(piecePoint.x - bot.x, piecePoint.z - bot.z);
    const approach = distance > 6 ? 1 : 0;

    return {
      moveX: toPoint.x * approach,
      moveZ: toPoint.z * approach,
      jump: false,
      aimAt: piecePoint,
      shoot: true,
      weaponId: distance < SHOTGUN_RANGE ? 'shotgun' : 'blaster',
      path: null,
    };
  }

  public thinkFlank(context: BrainContext, report: SightReport | null): BotIntent {
    const { bot, target, now } = context;
    if (!target) return this.thinkPatrol(context);

    // Flankenpunkt einmal waehlen, dann beharrlich anlaufen
    if (!this.brain.flankPoint || now - this.brain.stateSince > FLANK_TIMEOUT_MS) {
      this.brain.flankPoint = this.findFlankPoint(context, target);
      this.brain.stateSince = now;
      this.brain.invalidatePath();
    }

    // wenn inzwischen freie Sicht besteht, direkt angreifen
    if (report?.visible) return this.thinkEngage(context, report);

    const point = this.brain.flankPoint ?? target;
    const path = this.brain.botBrainMovement.planPath(context, point);
    const direction = pathDirection(path, bot, point);

    return {
      moveX: direction.x,
      moveZ: direction.z,
      jump: false,
      aimAt: { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z },
      shoot: false,
      weaponId: this.brain.botBrainMovement.weaponFor(report?.distance ?? 12),
      path,
    };
  }

  /** Sucht seitlich versetzt einen Punkt mit freier Sicht auf das Ziel. */
  public findFlankPoint(context: BrainContext, target: Player): Vec3Like {
    const { bot, perception } = context;
    const toTarget = normalize2(target.x - bot.x, target.z - bot.z);
    const distance = Math.min(10, Math.hypot(target.x - bot.x, target.z - bot.z));

    for (const spread of [1.1, 0.7, 1.6]) {
      for (const side of [this.brain.flankSide, -this.brain.flankSide]) {
        const candidate = {
          x: bot.x + (-toTarget.z * side * spread + toTarget.x * 0.4) * distance,
          y: bot.y,
          z: bot.z + (toTarget.x * side * spread + toTarget.z * 0.4) * distance,
        };

        const clamped = {
          x: Math.max(-GOAL_LIMIT, Math.min(GOAL_LIMIT, candidate.x)),
          y: candidate.y,
          z: Math.max(-GOAL_LIMIT, Math.min(GOAL_LIMIT, candidate.z)),
        };

        if (perception.hasClearLine(
          { x: clamped.x, y: clamped.y + PLAYER.eyeHeight, z: clamped.z },
          { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z },
          bot.id
        )) {
          return clamped;
        }
      }
    }

    return target;
  }

  /**
   * TURTLE: geschlossene Box um die eigene Zelle.
   *
   * Der Bot steht still, damit die vier Waende ringsum passen, und haelt das
   * Feuer an - die eigenen Waende waeren im Weg. Nach dem Dach wartet er kurz
   * ab; danach uebernimmt wieder der normale Zustandsautomat (und schiesst
   * sich notfalls durch die eigene Wand frei).
   */
  public thinkTurtle(context: BrainContext): BotIntent {
    const { bot, target, now } = context;

    if (!this.brain.blueprint) {
      this.brain.blueprint = createTurtleBox(bot);
      this.brain.holdUntil = 0;
    }

    const step = this.brain.blueprint.nextStep(now, bot);
    if (step) {
      context.requestBuild(step.type, step.gridX, step.gridY, step.gridZ, step.rotationY);
    }

    if (this.brain.blueprint.done) {
      if (this.brain.holdUntil === 0) {
        this.brain.holdUntil = now + TURTLE_HOLD_MS;
        // Cooldown startet mit dem Dach, nicht erst beim Verlassen der Box -
        // sonst wuerde der Bot sie sofort wieder aufbauen.
        this.brain.lastDefendAt = now;
      }
      if (now >= this.brain.holdUntil) {
        this.brain.blueprint = null;
        this.brain.holdUntil = 0;
      }
    }

    const distance = target
      ? Math.hypot(target.x - bot.x, target.z - bot.z)
      : Number.POSITIVE_INFINITY;

    return {
      moveX: 0,
      moveZ: 0,
      jump: false,
      aimAt: target ? { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z } : null,
      shoot: false,
      weaponId: this.brain.botBrainMovement.weaponFor(distance),
      path: null,
    };
  }
}
