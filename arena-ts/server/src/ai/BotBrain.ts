import type { BuildPieceType } from '@arena/shared/building/BuildingConfig';
import { PLAYER, WORLD, type Vec3Like } from '@arena/shared/config/GameConfig';
import type { WeaponId } from '@arena/shared/weapons/WeaponTypes';
import { isFriendly, type TeamId } from '@arena/shared/teams/TeamConfig';

import type { Player } from '../schema/GameState.ts';
import {
  createArchitektFortress,
  createTurtleBox,
  type BuildBlueprint,
} from './BuildBlueprints.ts';
import type { NavGrid } from './NavGrid.ts';
import { findPath } from './Pathfinder.ts';
import { BotPerception, type SightReport } from './BotPerception.ts';

export type BotState = 'PATROL' | 'FLANK' | 'ENGAGE' | 'BREACH' | 'TURTLE' | 'FORTIFY';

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
   * Wegpunkte vom NavGrid (Weltpunkte inkl. Hoehe, Startzelle ausgelassen).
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
  /** Team eines Spielers (fuer Deckung von Teamkameraden) */
  teamOf?: (playerId: string) => TeamId;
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
const FLANK_TIMEOUT_MS = 3500;

/** Unter dieser HP baut jeder Bot die geschlossene Schutzbox. */
const TURTLE_HP_THRESHOLD = 45;
/** Nach einem Kasten bleibt es ruhig, bevor wieder gebaut werden darf. */
const TURTLE_COOLDOWN_MS = 6000;
/** So lange bleibt der Bot nach dem Dach in der Box stehen. */
const TURTLE_HOLD_MS = 1400;

/** Der Architekt baut nur, wenn kein Gegner naeher ist als das. */
const FORTIFY_CALM_RANGE = 14;
/** ... und er seit dieser Zeit keinen Treffer kassiert hat. */
const FORTIFY_CALM_MS = 3000;
/**
 * Pause zwischen zwei Festungen.
 *
 * 8 s liessen den Architekten sein ganzes Budget in einer halben Minute
 * verpulvern (drei Tuerme auf denselben Fleck, danach war Ruhe). 45 s verteilen
 * die Bauwerke ueber die ganze Runde.
 */
const FORTIFY_COOLDOWN_MS = 45000;
/** Nach dem letzten Bauteil laeuft er hoechstens so lange auf die Plattform. */
const FORTIFY_SETTLE_MS = 2500;

/**
 * Bau-Budget je Bot und Karte.
 *
 * Frueher stand hier 2 mit der Begruendung "ein Bauwerk gleichzeitig". Weil
 * Bauteile nur durch Beschuss oder Explosionen verschwinden, hiess das in der
 * Praxis **ein Bauwerk pro Runde**: eine Festung hat acht Teile, eine
 * Schutzbox fuenf - nach dem ersten Bau war das Budget fuer immer aufgebraucht
 * und der Bot hat den Rest der Runde (und jeder folgenden, weil die Teile
 * stehen bleiben) nichts mehr gebaut. Genau deshalb sah man den Architekten
 * nur in den ersten Sekunden nach dem Kartenaufbau arbeiten.
 *
 * "Ein Bauwerk gleichzeitig" ergibt sich ohnehin aus der Blueprint-Sequenz:
 * solange `blueprint` laeuft, wird kein neues begonnen, und danach gelten die
 * Cooldowns (`TURTLE_COOLDOWN_MS`, `FORTIFY_COOLDOWN_MS`). Das Budget deckelt
 * jetzt nur noch, wie viel ein Bot ueberhaupt in die Welt setzen darf.
 */
const MAX_OWNED_PIECES = 40;

/** Pfad gilt 1,5 s, danach neu rechnen (Welt kann sich geaendert haben). */
const PATH_TTL_MS = 1500;
/** Bei erfolgloser Suche hoechstens alle 300 ms neu rechnen. */
const PATH_RETRY_MS = 300;
/** Patrol-Ziel bleibt ein paar Sekunden stehen, damit kein Pfad-Flattern entsteht. */
const PATROL_GOAL_MS = 4500;
/** So lange ohne echte Bewegung gilt ein Bot als festgesteckt. */
const STUCK_TIMEOUT_MS = 450;

/**
 * Grenze fuer Bot-Ziele.
 *
 * Frueher stand hier 26 (halbe 56-m-Arena). In der 480-m-Welt waeren alle
 * Flank- und Patrol-Ziele ins Zentrum geklebt - ein Bot am Kartenrand haette
 * 150 m weit laufen "wollen" und dabei nur an der naechsten Wand gestanden.
 */
const GOAL_LIMIT = WORLD.halfSize - 12;

/**
 * BotBrain - Zustandsautomat der KI.
 *
 * PATROL   kein Ziel in Sichtweite: laeuft einen Wegpunkt ueber das NavGrid an
 * ENGAGE   freie Sicht: ideale Distanz halten, seitlich laufen, gelegentlich springen
 * FLANK    statische Box im Weg: umlaeuft sie ueber einen echten Pfad
 * BREACH   Bauteil im Weg: gezielt auf das Bauteil schiessen, bis das Feld frei ist
 * TURTLE   unter 45 HP: geschlossene 1x1-Box (vier Waende + Dach) im 220-ms-Takt
 * FORTIFY  Architekt in ruhigen Phasen: zweistoeckige Festung mit Aussichtsplattform
 *
 * Die Klasse entscheidet nur - Bewegung, Zielen und Schiessen macht der Controller.
 * Sie erkennt auch Feststecken: bleibt ein Bot mit Pfad 450 ms am Fleck, springt
 * er einmal und laesst den Weg neu rechnen.
 */
export class BotBrain {
  public state: BotState = 'PATROL';

  private stateSince = 0;
  private lastDefendAt = 0;
  private lastFortifyAt = 0;
  private lastDamageAt = 0;
  private flankSide = 1;
  private flankPoint: Vec3Like | null = null;
  private nextJumpAt = 0;

  private patrolGoal: Vec3Like | null = null;
  private patrolGoalAt = 0;

  /** Kurzer Seitenschritt, um aus einer Mauerecke herauszukommen */
  private sidestepUntil = 0;
  private sidestep = { x: 0, z: 0 };

  private path: Vec3Like[] | null = null;
  private pathGoal: Vec3Like | null = null;
  private pathAt = 0;
  /** -Infinity: die erste Suche ist sofort faellig, auch bei now = 0 */
  private pathTriedAt = Number.NEGATIVE_INFINITY;

  private blueprint: BuildBlueprint | null = null;
  /** Wohin der Architekt nach dem Bau noch steigt */
  private focus: Vec3Like | null = null;
  private climbIndex = 0;
  /** Fortschritt auf der Hochlauf-Route (fuer den Sprung aus einer Ecke) */
  private climbDistance = Number.POSITIVE_INFINITY;
  private climbStuckSince = -1;
  private holdUntil = 0;
  private settleUntil = 0;

  private lastPos: { x: number; z: number } | null = null;
  private stuckSince = -1;
  private unstickCount = 0;

  /** Wie lange der aktuelle Zustand schon laeuft (ms). */
  public stateAge(now: number): number {
    return now - this.stateSince;
  }

  /** Wie oft der Bot aus einem Pfad-Stillstand befreit wurde (Tests/Diagnose). */
  public get recoveries(): number {
    return this.unstickCount;
  }

  /** Wird vom Raum aufgerufen, wenn der Bot getroffen wurde. */
  public notifyDamage(now: number): void {
    this.lastDamageAt = now;
  }

  /**
   * Weg verwerfen - der Controller oder die Feststeck-Erkennung ruft das auf.
   * Im naechsten Tick wird neu gerechnet.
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
      this.focus = null;
      this.climbIndex = 0;
      this.climbDistance = Number.POSITIVE_INFINITY;
      this.climbStuckSince = -1;
      this.holdUntil = 0;
      this.settleUntil = 0;
      this.invalidatePath();
    }

    let intent: BotIntent;

    switch (this.state) {
      case 'BREACH':
        intent = this.thinkBreach(context, report);
        break;
      case 'TURTLE':
        intent = this.thinkTurtle(context);
        break;
      case 'FORTIFY':
        intent = this.thinkFortify(context);
        break;
      case 'FLANK':
        intent = this.thinkFlank(context, report);
        break;
      case 'ENGAGE':
        intent = this.thinkEngage(context, report);
        break;
      case 'PATROL':
      default:
        intent = this.thinkPatrol(context);
        break;
    }

    this.applyStuckDetection(context, intent);

    // Seitenschritt: laeuft ein paar Zehntel quer, damit die Figur nicht in
    // einer Mauerecke klemmt (Rapier schiebt nur entlang der Wand, nicht aus
    // der Ecke heraus).
    if (context.now < this.sidestepUntil) {
      intent.moveX = this.sidestep.x;
      intent.moveZ = this.sidestep.z;
      intent.path = null;
    }

    return intent;
  }

  // --- Zustandswahl ------------------------------------------------------
  private chooseState(context: BrainContext, report: SightReport | null, now: number): BotState {
    const { bot, target } = context;

    // Laufenden Bau nicht mitten in der Sequenz abbrechen - ausser der
    // Architekt wird beim Bauen beschossen, dann war es keine ruhige Phase.
    if (this.blueprint && !this.blueprint.done) {
      const fortifyInterrupted =
        this.state === 'FORTIFY' &&
        this.lastDamageAt > 0 &&
        now - this.lastDamageAt < 600;

      if (!fortifyInterrupted) return this.state;
      this.blueprint = null;
      this.focus = null;
    }

    // Kurze Nachlaufzeit: der Bot bleibt in seiner Box, auch wenn die Sequenz
    // schon abgegeben ist.
    if (this.state === 'TURTLE' && this.holdUntil > now) return 'TURTLE';

    const canBuild = (context.ownedPieces ?? 0) < MAX_OWNED_PIECES;
    const hurt = bot.hp < TURTLE_HP_THRESHOLD;
    const recentlyDamaged = this.lastDamageAt > 0 && now - this.lastDamageAt < 1200;
    const turtleReady = this.lastDefendAt === 0 || now - this.lastDefendAt > TURTLE_COOLDOWN_MS;

    // TURTLE_BOX: unter 45 HP baut jeder Bot seine Schutzbox
    if (canBuild && turtleReady && (hurt || (target !== null && recentlyDamaged))) {
      return 'TURTLE';
    }

    // Der Architekt steigt nach dem letzten Bauteil noch auf die Plattform.
    if (
      this.state === 'FORTIFY' &&
      this.blueprint !== null &&
      this.blueprint.done &&
      this.settleUntil > now
    ) {
      return 'FORTIFY';
    }

    // ARCHITEKT_FORTRESS: nur der Architekt und nur in ruhigen Phasen
    if (this.isArchitect(context) && canBuild) {
      const fortifyReady =
        this.lastFortifyAt === 0 || now - this.lastFortifyAt > FORTIFY_COOLDOWN_MS;
      if (fortifyReady && this.isCalm(context, report, now)) return 'FORTIFY';
    }

    if (!target) return 'PATROL';

    const friendlyCover = report !== null && this.isFriendlyCover(context, report);

    if (this.state === 'BREACH' && now - this.stateSince < BREACH_TIMEOUT_MS) {
      if (report && !report.visible && report.block === 'build' && !friendlyCover) return 'BREACH';
    }

    if (!report || report.visible) return 'ENGAGE';
    // Getarnter Spieler im hohen Gras: nicht verfolgen, nur weiterlaufen.
    if (report.block === 'grass') return 'PATROL';
    // Deckung von Teamkameraden wird nicht zerschossen - dann umlaufen.
    if (report.block === 'build') return friendlyCover ? 'FLANK' : 'BREACH';
    return 'FLANK';
  }

  /**
   * Gehoert das Bauteil im Weg einem Teamkameraden?
   *
   * Im FFA gibt es keine Teamkameraden, dann ist die Antwort immer `false`.
   * `report.pieceId` ist die ID des getroffenen Bauteils; der Raum liefert
   * ueber `teamOf` das Team seines Besitzers.
   */
  private isFriendlyCover(context: BrainContext, report: SightReport): boolean {
    if (!report.pieceId || !context.teamOf) return false;
    return isFriendly(context.bot.team, context.teamOf(report.pieceId));
  }

  private isArchitect(context: BrainContext): boolean {
    return /architekt/i.test(context.bot.name);
  }

  /** Ruhig = kein naher Gegner in Sicht und seit ein paar Sekunden kein Treffer. */
  private isCalm(context: BrainContext, report: SightReport | null, now: number): boolean {
    if (this.lastDamageAt > 0 && now - this.lastDamageAt < FORTIFY_CALM_MS) return false;
    if (!context.target) return true;
    if (!report) return true;
    return !report.visible || report.distance > FORTIFY_CALM_RANGE;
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

    // Freundliche Deckung: nicht draufschiessen, sondern umlaufen
    if (this.isFriendlyCover(context, report)) return this.thinkFlank(context, report);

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
  private thinkTurtle(context: BrainContext): BotIntent {
    const { bot, target, now } = context;

    if (!this.blueprint) {
      this.blueprint = createTurtleBox(bot);
      this.holdUntil = 0;
    }

    const step = this.blueprint.nextStep(now, bot);
    if (step) {
      context.requestBuild(step.type, step.gridX, step.gridY, step.gridZ, step.rotationY);
    }

    if (this.blueprint.done) {
      if (this.holdUntil === 0) {
        this.holdUntil = now + TURTLE_HOLD_MS;
        // Cooldown startet mit dem Dach, nicht erst beim Verlassen der Box -
        // sonst wuerde der Bot sie sofort wieder aufbauen.
        this.lastDefendAt = now;
      }
      if (now >= this.holdUntil) {
        this.blueprint = null;
        this.holdUntil = 0;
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
      weaponId: this.weaponFor(distance),
      path: null,
    };
  }

  /**
   * FORTIFY: der Architekt baut seine zweistoeckige Festung.
   *
   * Nach drei Stuetzwanden und der Rampe laeuft er die Route zum Rampenfuss
   * und hinauf; das Tor im Blueprint gibt die obere Etage erst ab y > 2 frei.
   * Danach steigt er noch auf die Plattform und uebernimmt wieder Kampf/Patrol.
   */
  private thinkFortify(context: BrainContext): BotIntent {
    const { bot, target, now } = context;

    if (!this.blueprint) {
      const toward = target
        ? normalize2(target.x - bot.x, target.z - bot.z)
        : { x: 0, y: 0, z: -1 };

      this.blueprint = createArchitektFortress(bot, toward);
      this.focus = this.blueprint.focus;
      this.climbIndex = 0;
      this.climbDistance = Number.POSITIVE_INFINITY;
      this.climbStuckSince = -1;
      this.holdUntil = 0;
      this.settleUntil = 0;
    }

    const blueprint = this.blueprint;

    // nextStep wertet auch das Tor aus; waehrend des Wartens wird nicht gebaut
    const step = blueprint.nextStep(now, bot);
    if (step) {
      context.requestBuild(step.type, step.gridX, step.gridY, step.gridZ, step.rotationY);
    }

    if (blueprint.waiting) {
      return this.thinkClimb(context, blueprint);
    }

    if (blueprint.done) {
      if (this.settleUntil === 0) this.settleUntil = now + FORTIFY_SETTLE_MS;

      const arrived = bot.y > 3.2;
      if (this.focus && !arrived && now <= this.settleUntil) {
        const direction = normalize2(this.focus.x - bot.x, this.focus.z - bot.z);

        return {
          moveX: direction.x,
          moveZ: direction.z,
          jump: false,
          aimAt: null,
          shoot: false,
          weaponId: this.weaponFor(12),
          path: null,
        };
      }

      this.lastFortifyAt = now;
      this.blueprint = null;
      this.focus = null;
    }

    const distance = target
      ? Math.hypot(target.x - bot.x, target.z - bot.z)
      : Number.POSITIVE_INFINITY;

    // Beim Bauen stillstehen - sonst landet kein Bauteil um die eigene Zelle.
    return {
      moveX: 0,
      moveZ: 0,
      jump: false,
      aimAt: null,
      shoot: false,
      weaponId: this.weaponFor(distance),
      path: null,
    };
  }

  /** Route zum Rampenfuss und hinauf (Punkte kommen aus dem Blueprint). */
  private thinkClimb(context: BrainContext, blueprint: BuildBlueprint): BotIntent {
    const { bot, now } = context;
    const route = blueprint.climbRoute;

    if (!route || route.length === 0) {
      const hint = blueprint.gate?.hint;
      const direction = hint ? normalize2(hint.x - bot.x, hint.z - bot.z) : { x: 0, y: 0, z: 0 };
      return {
        moveX: direction.x,
        moveZ: direction.z,
        jump: false,
        aimAt: null,
        shoot: false,
        weaponId: this.weaponFor(12),
        path: null,
      };
    }

    let waypoint = route[Math.min(this.climbIndex, route.length - 1)]!;

    while (
      this.climbIndex < route.length - 1 &&
      Math.hypot(waypoint.x - bot.x, waypoint.z - bot.z) < 0.9
    ) {
      this.climbIndex += 1;
      waypoint = route[this.climbIndex]!;
      this.climbDistance = Number.POSITIVE_INFINITY;
      this.climbStuckSince = -1;
    }

    // Kommt der Bot nicht naeher (z. B. Truhe im Weg), springt er einmal -
    // die Feldtruhen sind nur 0,9 m hoch.
    const remaining = Math.hypot(waypoint.x - bot.x, waypoint.z - bot.z);
    if (remaining < this.climbDistance - 0.05) {
      this.climbDistance = remaining;
      this.climbStuckSince = -1;
    } else if (this.climbStuckSince < 0) {
      this.climbStuckSince = now;
    }
    const jump = this.climbStuckSince >= 0 && now - this.climbStuckSince > 400;

    const direction = normalize2(waypoint.x - bot.x, waypoint.z - bot.z);

    return {
      moveX: direction.x,
      moveZ: direction.z,
      jump,
      aimAt: null,
      shoot: false,
      weaponId: this.weaponFor(12),
      path: null,
    };
  }

  /**
   * Feststecken: will der Bot laufen, kommt aber 450 ms nicht vom Fleck, wird
   * der Pfad verworfen und er springt einmal.
   *
   * Ohne Pfad (Ziel unerreichbar) waehlt er zusaetzlich ein neues Patrol- bzw.
   * Flankenziel. Sonst liefe er endlos gegen dieselbe Mauer - in der offenen
   * Welt mit Festungsmauern und Rampen kommt das sonst staendig vor.
   */
  private applyStuckDetection(context: BrainContext, intent: BotIntent): void {
    const { now, bot } = context;
    const previous = this.lastPos;
    this.lastPos = { x: bot.x, z: bot.z };

    // Wer stehen bleiben will (Zielen, Bauen, TURTLE), steckt nicht fest.
    const wantsToMove = Math.hypot(intent.moveX, intent.moveZ) > 0.15;
    if (!wantsToMove) {
      this.stuckSince = -1;
      return;
    }

    if (!previous) return;

    const moved = Math.hypot(bot.x - previous.x, bot.z - previous.z);
    if (moved >= 0.03) {
      this.stuckSince = -1;
      return;
    }

    if (this.stuckSince < 0) this.stuckSince = now;
    if (now - this.stuckSince < STUCK_TIMEOUT_MS) return;

    this.stuckSince = -1;
    this.unstickCount += 1;
    this.invalidatePath();

    // Quer zur gewuenschten Richtung ausweichen, Seite abwechselnd
    const side = this.unstickCount % 2 === 0 ? 1 : -1;
    this.sidestep = { x: -intent.moveZ * side, z: intent.moveX * side };
    this.sidestepUntil = now + 700;

    // Kein Pfad heisst: der direkte Weg ist zu. Neues Ziel, neue Richtung.
    if (!intent.path || intent.path.length === 0) {
      this.patrolGoal = null;
      this.flankPoint = null;
      this.patrolGoalAt = 0;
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
/** Zufaelliges Patrol-Ziel rund um den Bot (bleibt ein paar Sekunden stehen). */
function pickPatrolGoal(bot: Player): Vec3Like {
  const angle = Math.random() * Math.PI * 2;
  const radius = 6 + Math.random() * 16;

  return {
    x: Math.max(-GOAL_LIMIT, Math.min(GOAL_LIMIT, bot.x + Math.cos(angle) * radius)),
    y: bot.y,
    z: Math.max(-GOAL_LIMIT, Math.min(GOAL_LIMIT, bot.z + Math.sin(angle) * radius)),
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
