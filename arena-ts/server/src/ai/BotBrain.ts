import { GRID_SIZE } from '@arena/shared/building/BuildingConfig';
import { PLAYER, type Vec3Like } from '@arena/shared/config/GameConfig';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';

import type { Player } from '../schema/GameState.ts';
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
}

export interface BrainContext {
  now: number;
  deltaSeconds: number;
  bot: Player;
  target: Player | null;
  perception: BotPerception;
  eye: Vec3Like;
  /** Baut eine Wand im Rasterfeld; true wenn platziert */
  requestBuild: (gridX: number, gridY: number, gridZ: number, rotationY: number) => boolean;
}

/** Ab dieser Entfernung ist die Waffe zu kurz - dann Schrotflinte */
const SHOTGUN_RANGE = 8;
const IDEAL_MIN = 10;
const IDEAL_MAX = 15;
const BREACH_TIMEOUT_MS = 6000;
const DEFEND_TIMEOUT_MS = 2500;
const DEFEND_COOLDOWN_MS = 6000;
const DEFEND_HP_THRESHOLD = 50;
const FLANK_TIMEOUT_MS = 3500;

/**
 * BotBrain - Zustandsautomat der KI.
 *
 * PATROL  kein Ziel in Sichtweite: zufaellig wandern
 * ENGAGE  freie Sicht: ideale Distanz halten, seitlich laufen, gelegentlich springen
 * FLANK   statische Box im Weg: seitlichen Punkt umlaufen
 * BREACH  Bauteil im Weg: gezielt auf das Bauteil schiessen, bis das Feld frei ist
 * DEFEND_BUILD  Schaden genommen oder unter 50 HP: Wand vor sich bauen und decken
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

  /** Wie lange der aktuelle Zustand schon laeuft (ms). */
  public stateAge(now: number): number {
    return now - this.stateSince;
  }

  /** Wird vom Raum aufgerufen, wenn der Bot getroffen wurde. */
  public notifyDamage(now: number): void {
    this.lastDamageAt = now;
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

    const recentlyDamaged = this.lastDamageAt > 0 && now - this.lastDamageAt < 1200;
    const cooldownReady =
      this.lastDefendAt === 0 || now - this.lastDefendAt > DEFEND_COOLDOWN_MS;

    const wantsDefend =
      cooldownReady && (bot.hp < DEFEND_HP_THRESHOLD || recentlyDamaged);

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
    const direction = wander(context);
    return {
      moveX: direction.x,
      moveZ: direction.z,
      jump: false,
      aimAt: null,
      shoot: false,
      weaponId: this.weaponFor(Infinity),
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
    };
  }

  private thinkFlank(context: BrainContext, report: SightReport | null): BotIntent {
    const { bot, target, now, perception, eye } = context;
    if (!target) return this.thinkPatrol(context);

    // Flankenpunkt einmal waehlen, dann beharrlich anlaufen
    if (!this.flankPoint || now - this.stateSince > FLANK_TIMEOUT_MS) {
      this.flankPoint = this.findFlankPoint(context, target);
      this.stateSince = now;
    }

    const point = this.flankPoint ?? target;
    const toPoint = normalize2(point.x - bot.x, point.z - bot.z);

    // wenn inzwischen freie Sicht besteht, direkt angreifen
    if (report?.visible) return this.thinkEngage(context, report);

    return {
      moveX: toPoint.x,
      moveZ: toPoint.z,
      jump: false,
      aimAt: { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z },
      shoot: false,
      weaponId: this.weaponFor(report?.distance ?? 12),
    };
    void perception;
    void eye;
  }

  /** Sucht seitlich versetzt einen Punkt mit freier Sicht auf das Ziel. */
  private findFlankPoint(context: BrainContext, target: Player): Vec3Like {
    const { bot, perception, eye } = context;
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

        if (perception.hasClearLine({ x: clamped.x, y: clamped.y + PLAYER.eyeHeight, z: clamped.z }, {
          x: target.x,
          y: target.y + PLAYER.eyeHeight,
          z: target.z,
        }, bot.id)) {
          return clamped;
        }
      }
    }

    void eye;
    return target;
  }

  private thinkDefend(context: BrainContext, report: SightReport | null): BotIntent {
    const { bot, target, now } = context;
    if (!target) return this.thinkPatrol(context);

    // Wand in Blickrichtung des Angreifers vor sich setzen
    const toAttacker = normalize2(target.x - bot.x, target.z - bot.z);
    const rotationY = (((Math.atan2(-toAttacker.x, -toAttacker.z) * 180) / Math.PI) + 360) % 360;
    const snappedRotation = Math.round(rotationY / 90) * 90;

    const frontX = bot.x + toAttacker.x * GRID_SIZE * 1.2;
    const frontZ = bot.z + toAttacker.z * GRID_SIZE * 1.2;

    const gridX = Math.round(frontX / GRID_SIZE);
    const gridZ = Math.round(frontZ / GRID_SIZE);
    const gridY = Math.floor(bot.y / GRID_SIZE);

    const placed = context.requestBuild(gridX, gridY, gridZ, snappedRotation);
    if (placed) this.lastDefendAt = now;

    // hinter die Wand zurueckweichen und weiterfeuern
    return {
      moveX: -toAttacker.x * 0.9,
      moveZ: -toAttacker.z * 0.9,
      jump: false,
      aimAt: { x: target.x, y: target.y + PLAYER.eyeHeight, z: target.z },
      shoot: true,
      weaponId: this.weaponFor(report?.distance ?? 12),
    };
  }

  private weaponFor(distance: number): WeaponId {
    if (!Number.isFinite(distance)) return 'pistol';
    return distance < SHOTGUN_RANGE ? 'shotgun' : 'blaster';
  }
}

// --- Hilfen --------------------------------------------------------------
function wander(context: BrainContext): Vec3Like {
  const angle = Math.sin(context.now / 2400 + context.bot.x) * Math.PI * 2;
  return { x: Math.sin(angle), y: 0, z: Math.cos(angle) };
}

function normalize2(x: number, z: number): Vec3Like {
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, y: 0, z: z / length };
}
