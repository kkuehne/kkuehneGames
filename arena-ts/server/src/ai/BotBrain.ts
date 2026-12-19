import type { BuildPieceType } from '@arena/shared/building/BuildingConfig';
import { PLAYER, type Vec3Like } from '@arena/shared/config/GameConfig';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import type { Player } from '../schema/GameState.ts';
import { createDefensiveBox, createHighgroundRamp, type BuildBlueprint } from './BuildBlueprints.ts';
import type { NavGrid } from './NavGrid.ts';
import { findPath } from './Pathfinder.ts';
import { BotPerception, type SightReport } from './BotPerception.ts';

export type BotState = 'PATROL' | 'FLANK' | 'ENGAGE' | 'BREACH' | 'DEFEND_BUILD';

/** Was der Controller in diesem Tick tun soll. */
export interface BotIntent {
  moveX: number;
  moveZ: number;
  jump: boolean;
  /** Weltpunkt, auf den gezielt wird (null = nicht schiessen) */
  aimAt: Vec3Like | null;
  shoot: boolean;
  weaponId: WeaponId;
  /**
   * Wegpunkte vom NavGrid (Weltpunkte, Startzelle ausgelassen).
   * null = direkt in moveX/moveZ-Richtung laufen (Kampf, freie Sicht).
   */
  path: Vec3Like[] | null;
}

export interface BrainContext {
  now: number;
  deltaSeconds: number;
  bot: Player;
  target: Player | null;
  perception: BotPerception;
  eye: Vec3Like;
  /** Begehbares Raster; ohne Raster laufen die Bots wie frueher geradeaus. */
  nav?: NavGrid | null;
  /** Wie viele Bauteile dieser Bot gerade in der Welt hat. */
  ownedPieces?: number;
  /** Baut ein Bauteil im Rasterfeld; true wenn platziert */
  requestBuild: (
    type: BuildPieceType,
    gridX: number,
    gridY: number,
    gridZ: number,
    rotationY: number
  ) => boolean;
}

/** Ab dieser Entfernung ist die Waffe zu kurz - dann Schrotflinte */
const SHOTGUN_RANGE = 8;
const IDEAL_MIN = 10;
const IDEAL_MAX = 15;
const BREACH_TIMEOUT_MS = 6000;
const DEFEND_TIMEOUT_MS = 2500;
const DEFEND_COOLDOWN_MS = 6000;
const DEFEND_HP_THRESHOLD = 50;
/**
 * Ab so vielen eigenen Bauteilen in der Welt beginnt ein Bot keinen neuen Kasten.
 * Ein DEFENSIVE_BOX besteht aus fuenf Teilen - die Schwelle bedeutet praktisch
 * "ein Bauwerk gleichzeitig", unabhaengig von Respawns.
 */
const MAX_OWNED_PIECES = 2;
const FLANK_TIMEOUT_MS = 3500;

/** Pfad gilt 1,5 s, danach neu rechnen (Welt kann sich geaendert haben). */
const PATH_TTL_MS = 1500;
/** Bei erfolgloser Suche hoechstens alle 300 ms neu rechnen. */
const PATH_RETRY_MS = 300;
/** Patrol-Ziel bleibt ein paar Sekunden stehen, damit kein Pfad-Flattern entsteht. */
const PATROL_GOAL_MS = 4500;

/**
 * BotBrain - Zustandsautomat der KI.
 *
 * PATROL  kein Ziel in Sichtweite: laeuft einen Wegpunkt ueber das NavGrid an
 * ENGAGE  freie Sicht: ideale Distanz halten, seitlich laufen, gelegentlich springen
 * FLANK   statische Box im Weg: umlaeuft sie ueber einen echten Pfad
 * BREACH  Bauteil im Weg: gezielt auf das Bauteil schiessen, bis das Feld frei ist
 * DEFEND_BUILD  Schaden genommen oder unter 50 HP: Bau-Blueprint (Kasten/Hochgrund)
 *
 * Die Klasse entscheidet nur - Bewegung, Zielen und Schiessen macht der Controller.
 */
export class BotBrain {
  public state: BotState = 'PATROL';

  private stateSince = 0;
  private lastDefendAt = 0;
  private lastDamageAt = 0;
  private flankSide = 1;
  private flankPoint: Vec3Like | null = null;
  private nextJumpAt = 0;

  private patrolGoal: Vec3Like | null = null;
  private patrolGoalAt = 0;

  private path: Vec3Like[] | null = null;
  private pathGoal: Vec3Like | null = null;
  private pathAt = 0;
  private pathTriedAt = 0;

  private blueprint: BuildBlueprint | null = null;

  /** Wie lange der aktuelle Zustand schon laeuft (ms). */
  public stateAge(now: number): number {
    return now - this.stateSince;
  }

  /** Wird vom Raum aufgerufen, wenn der Bot getroffen wurde. */
  public notifyDamage(now: number): void {
    this.lastDamageAt = now;
  }

  /**
   * Weg verwerfen - der Controller ruft das auf, wenn der Bot an einer Kante
   * haengt (physikalisch kaum vorangekommen). Im naechsten Tick wird neu gerechnet.
   */
  public invalidatePath(): void {
    this.path = null;
    this.pathGoal = null;
    this.pathTriedAt = 0;
  }

  public think(context: BrainContext): BotIntent {
    const { now, bot, target } = context;

    const report = target ? context.perception.scan(context.eye, target, bot.id) : null;
    const nextState = this.chooseState(context, report, now);

    if (nextState !== this.state) {
      this.state = nextState;
      this.stateSince = now;
      this.flankPoint = null;
      this.flankSide = Math.random() > 0.5 ? 1 : -1;
      this.blueprint = null;
      this.invalidatePath();
    }

    switch (this.state) {
      case 'BREACH':
        return this.thinkBreach(context, report);
      case 'DEFEND_BUILD':
        return this.thinkDefend(context, report);
      case 'FLANK':
        return this.thinkFlank(context, report);
      case 'ENGAGE':
        return this.thinkEngage(context, report);
      case 'PATROL':
      default:
        return this.thinkPatrol(context);
    }
  }

  // --- Zustandswahl ------------------------------------------------------
  private chooseState(context: BrainContext, report: SightReport | null, now: number): BotState {
    const { bot, target } = context;

    if (!target) return 'PATROL';

    // Laufenden Bau nicht mitten in der Sequenz abbrechen (Budget hin oder her)
    if (this.blueprint && !this.blueprint.done) return 'DEFEND_BUILD';

    const recentlyDamaged = this.lastDamageAt > 0 && now - this.lastDamageAt < 1200;
    const cooldownReady =
      this.lastDefendAt === 0 || now - this.lastDefendAt > DEFEND_COOLDOWN_MS;
    const canBuild = (context.ownedPieces ?? 0) < MAX_OWNED_PIECES;

    const wantsDefend =
      cooldownReady && canBuild && (bot.hp < DEFEND_HP_THRESHOLD || recentlyDamaged);

    if (wantsDefend) return 'DEFEND_BUILD';

    // laufende Zustaende nicht sofort abbrechen
    if (this.state === 'DEFEND_BUILD' && now - this.stateSince < DEFEND_TIMEOUT_MS) {
      return 'DEFEND_BUILD';
    }

    if (this.state === 'BREACH' && now - this.stateSince < BREACH_TIMEOUT_MS) {
      if (report && !report.visible && report.block === 'build') return 'BREACH';
    }

    if (!report || report.visible) return 'ENGAGE';
    if (report.block === 'build') return 'BREACH';
    return 'FLANK';
  }

  // --- Zustaende ---------------------------------------------------------
  private thinkPatrol(context: BrainContext): BotIntent {
    const { bot, now } = context;

    const reached =
      this.patrolGoal !== null &&
      Math.hypot(this.patrolGoal.x - bot.x, this.patrolGoal.z - bot.z) < 1.5;
    const expired = now - this.patrolGoalAt > PATROL_GOAL_MS;

    if (!this.patrolGoal || reached || expired) {
      this.patrolGoal = pickPatrolGoal(bot);
      this.patrolGoalAt = now;
    }

    const goal = this.patrolGoal;
    const path = this.planPath(context, goal);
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

  private thinkEngage(context: BrainContext, report: SightReport | null): BotIntent {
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
    if (now >= this.nextJumpAt && distance < IDEAL_MAX + 6) {
      jump = true;
      this.nextJumpAt = now + 1600 + Math.random() * 1800;
    }
    void deltaSeconds;

    return {
      moveX: move.x,
      moveZ: move.z,
      jump,
      aimAt: { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z },
      shoot: true,
      weaponId: this.weaponFor(distance),
      path: null,
    };
  }

  private thinkBreach(context: BrainContext, report: SightReport | null): BotIntent {
    const { bot, target } = context;
    if (!target || !report || report.visible) return this.thinkEngage(context, report);

    const piecePoint = report.hitPoint;

    if (report.block !== 'build' || !piecePoint) {
      return this.thinkFlank(context, report);
    }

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

  private thinkFlank(context: BrainContext, report: SightReport | null): BotIntent {
    const { bot, target, now } = context;
    if (!target) return this.thinkPatrol(context);

    // Flankenpunkt einmal waehlen, dann beharrlich anlaufen
    if (!this.flankPoint || now - this.stateSince > FLANK_TIMEOUT_MS) {
      this.flankPoint = this.findFlankPoint(context, target);
      this.stateSince = now;
      this.invalidatePath();
    }

    // wenn inzwischen freie Sicht besteht, direkt angreifen
    if (report?.visible) return this.thinkEngage(context, report);

    const point = this.flankPoint ?? target;
    const path = this.planPath(context, point);
    const direction = pathDirection(path, bot, point);

    return {
      moveX: direction.x,
      moveZ: direction.z,
      jump: false,
      aimAt: { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z },
      shoot: false,
      weaponId: this.weaponFor(report?.distance ?? 12),
      path,
    };
  }

  /** Sucht seitlich versetzt einen Punkt mit freier Sicht auf das Ziel. */
  private findFlankPoint(context: BrainContext, target: Player): Vec3Like {
    const { bot, perception } = context;
    const toTarget = normalize2(target.x - bot.x, target.z - bot.z);
    const distance = Math.min(10, Math.hypot(target.x - bot.x, target.z - bot.z));

    for (const spread of [1.1, 0.7, 1.6]) {
      for (const side of [this.flankSide, -this.flankSide]) {
        const candidate = {
          x: bot.x + (-toTarget.z * side * spread + toTarget.x * 0.4) * distance,
          y: bot.y,
          z: bot.z + (toTarget.x * side * spread + toTarget.z * 0.4) * distance,
        };

        const clamped = {
          x: Math.max(-26, Math.min(26, candidate.x)),
          y: candidate.y,
          z: Math.max(-26, Math.min(26, candidate.z)),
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

  private thinkDefend(context: BrainContext, report: SightReport | null): BotIntent {
    const { bot, target, now } = context;
    if (!target) return this.thinkPatrol(context);

    const toAttacker = normalize2(target.x - bot.x, target.z - bot.z);

    if (
      !this.blueprint &&
      (context.ownedPieces ?? 0) < MAX_OWNED_PIECES &&
      (this.lastDefendAt === 0 || now - this.lastDefendAt > DEFEND_COOLDOWN_MS)
    ) {
      this.blueprint = this.chooseBlueprint(context, toAttacker);
    }

    if (this.blueprint) {
      const step = this.blueprint.nextStep(now);
      if (step) {
        context.requestBuild(step.type, step.gridX, step.gridY, step.gridZ, step.rotationY);
      }

      if (this.blueprint.done) {
        this.lastDefendAt = now;
        this.blueprint = null;
      }
    }

    // hinter die Wand zurueckweichen und weiterfeuern
    return {
      moveX: -toAttacker.x * 0.9,
      moveZ: -toAttacker.z * 0.9,
      jump: false,
      aimAt: { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z },
      shoot: true,
      weaponId: this.weaponFor(report?.distance ?? 12),
      path: null,
    };
  }

  /** Der Architekt baut sich nach oben, alle anderen einen schuetzenden Kasten. */
  private chooseBlueprint(context: BrainContext, toward: Vec3Like): BuildBlueprint {
    const bot = context.bot;
    if (/architekt/i.test(bot.name)) return createHighgroundRamp(bot, toward);
    return createDefensiveBox(bot, toward);
  }

  /**
   * Pfad zum Ziel besorgen - mit Cache.
   *
   * Neu gerechnet wird, wenn kein Pfad da ist, er aelter als 1,5 s ist oder das
   * Ziel mehr als 1 m gewandert ist. Erfolglose Suchen werden 300 ms gesperrt,
   * damit ein unerreichbares Ziel nicht jeden Tick A* ausloest.
   */
  private planPath(context: BrainContext, goal: Vec3Like): Vec3Like[] | null {
    const { nav, bot, now } = context;
    if (!nav) return null;

    const goalMoved =
      !this.pathGoal || Math.hypot(goal.x - this.pathGoal.x, goal.z - this.pathGoal.z) > 1;

    if (this.path && !goalMoved && now - this.pathAt < PATH_TTL_MS) return this.path;
    if (now - this.pathTriedAt < PATH_RETRY_MS) return this.path;

    this.pathTriedAt = now;
    this.pathAt = now;
    this.pathGoal = { x: goal.x, y: goal.y, z: goal.z };
    this.path = findPath(nav, bot, goal);

    return this.path;
  }

  private weaponFor(distance: number): WeaponId {
    if (!Number.isFinite(distance)) return 'pistol';
    return distance < SHOTGUN_RANGE ? 'shotgun' : 'blaster';
  }
}

// --- Hilfen --------------------------------------------------------------
/** Zufaelliges Patrol-Ziel in der Arena (bleibt ein paar Sekunden stehen). */
function pickPatrolGoal(bot: Player): Vec3Like {
  const angle = Math.random() * Math.PI * 2;
  const radius = 6 + Math.random() * 16;

  return {
    x: Math.max(-26, Math.min(26, bot.x + Math.cos(angle) * radius)),
    y: bot.y,
    z: Math.max(-26, Math.min(26, bot.z + Math.sin(angle) * radius)),
  };
}

/** Richtung zum naechsten Wegpunkt - oder direkt zum Ziel, wenn es keinen Pfad gibt. */
function pathDirection(path: Vec3Like[] | null, bot: Player, goal: Vec3Like): Vec3Like {
  const waypoint = path && path.length > 0 ? path[0]! : goal;
  return normalize2(waypoint.x - bot.x, waypoint.z - bot.z);
}

function normalize2(x: number, z: number): Vec3Like {
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, y: 0, z: z / length };
}
