import type {
  BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import {
  WORLD,
  type Vec3Like,
} from '@arena/shared/config/GameConfig';
import type {
  WeaponId,
} from '@arena/shared/weapons/WeaponTypes';
import {
  isFriendly,
  type TeamId,
} from '@arena/shared/teams/TeamConfig';
import type {
  Player,
} from '../schema/GameState.ts';
import {
  type BuildBlueprint,
} from './BuildBlueprints.ts';
import type {
  NavGrid,
} from './NavGrid.ts';
import {
  BotPerception,
  type SightReport,
} from './BotPerception.ts';
import { BotBrainBuild } from './BotBrainBuild.ts';
import { BotBrainAssault } from './BotBrainAssault.ts';
import { BotBrainMovement } from './BotBrainMovement.ts';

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
export const SHOTGUN_RANGE = 8;
export const IDEAL_MIN = 10;
export const IDEAL_MAX = 15;
export const BREACH_TIMEOUT_MS = 6000;
export const FLANK_TIMEOUT_MS = 3500;

/** Unter dieser HP baut jeder Bot die geschlossene Schutzbox. */
export const TURTLE_HP_THRESHOLD = 45;
/** Nach einem Kasten bleibt es ruhig, bevor wieder gebaut werden darf. */
export const TURTLE_COOLDOWN_MS = 6000;
/** So lange bleibt der Bot nach dem Dach in der Box stehen. */
export const TURTLE_HOLD_MS = 1400;

/** Der Architekt baut nur, wenn kein Gegner naeher ist als das. */
export const FORTIFY_CALM_RANGE = 14;
/** ... und er seit dieser Zeit keinen Treffer kassiert hat. */
export const FORTIFY_CALM_MS = 3000;
/**
 * Pause zwischen zwei Festungen.
 *
 * 8 s liessen den Architekten sein ganzes Budget in einer halben Minute
 * verpulvern (drei Tuerme auf denselben Fleck, danach war Ruhe). 45 s verteilen
 * die Bauwerke ueber die ganze Runde.
 */
export const FORTIFY_COOLDOWN_MS = 45000;
/** Nach dem letzten Bauteil laeuft er hoechstens so lange auf die Plattform. */
export const FORTIFY_SETTLE_MS = 2500;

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
export const MAX_OWNED_PIECES = 40;

/** Pfad gilt 1,5 s, danach neu rechnen (Welt kann sich geaendert haben). */
export const PATH_TTL_MS = 1500;
/** Bei erfolgloser Suche hoechstens alle 300 ms neu rechnen. */
export const PATH_RETRY_MS = 300;
/** Patrol-Ziel bleibt ein paar Sekunden stehen, damit kein Pfad-Flattern entsteht. */
export const PATROL_GOAL_MS = 4500;
/** So lange ohne echte Bewegung gilt ein Bot als festgesteckt. */
export const STUCK_TIMEOUT_MS = 450;

/**
 * Grenze fuer Bot-Ziele.
 *
 * Frueher stand hier 26 (halbe 56-m-Arena). In der 480-m-Welt waeren alle
 * Flank- und Patrol-Ziele ins Zentrum geklebt - ein Bot am Kartenrand haette
 * 150 m weit laufen "wollen" und dabei nur an der naechsten Wand gestanden.
 */
export const GOAL_LIMIT = WORLD.halfSize - 12;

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
  public stateSince = 0;
  public lastDefendAt = 0;
  public lastFortifyAt = 0;
  public lastDamageAt = 0;
  public flankSide = 1;
  public flankPoint: Vec3Like | null = null;
  public nextJumpAt = 0;
  public patrolGoal: Vec3Like | null = null;
  public patrolGoalAt = 0;
  /** Kurzer Seitenschritt, um aus einer Mauerecke herauszukommen */
  public sidestepUntil = 0;
  public sidestep = { x: 0, z: 0 };
  public path: Vec3Like[] | null = null;
  public pathGoal: Vec3Like | null = null;
  public pathAt = 0;
  /** -Infinity: die erste Suche ist sofort faellig, auch bei now = 0 */
  public pathTriedAt = Number.NEGATIVE_INFINITY;
  public blueprint: BuildBlueprint | null = null;
  /** Wohin der Architekt nach dem Bau noch steigt */
  public focus: Vec3Like | null = null;
  public climbIndex = 0;
  /** Fortschritt auf der Hochlauf-Route (fuer den Sprung aus einer Ecke) */
  public climbDistance = Number.POSITIVE_INFINITY;
  public climbStuckSince = -1;
  public holdUntil = 0;
  public settleUntil = 0;
  public lastPos: { x: number; z: number } | null = null;
  public stuckSince = -1;
  public unstickCount = 0;

  public readonly botBrainBuild = new BotBrainBuild(this);
  public readonly botBrainAssault = new BotBrainAssault(this);
  public readonly botBrainMovement = new BotBrainMovement(this);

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
        intent = this.botBrainAssault.thinkBreach(context, report);
        break;
      case 'TURTLE':
        intent = this.botBrainAssault.thinkTurtle(context);
        break;
      case 'FORTIFY':
        intent = this.botBrainBuild.thinkFortify(context);
        break;
      case 'FLANK':
        intent = this.botBrainAssault.thinkFlank(context, report);
        break;
      case 'ENGAGE':
        intent = this.botBrainAssault.thinkEngage(context, report);
        break;
      case 'PATROL':
      default:
        intent = this.botBrainAssault.thinkPatrol(context);
        break;
    }

    this.botBrainMovement.applyStuckDetection(context, intent);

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
  public chooseState(context: BrainContext, report: SightReport | null, now: number): BotState {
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
  public isFriendlyCover(context: BrainContext, report: SightReport): boolean {
    if (!report.pieceId || !context.teamOf) return false;
    return isFriendly(context.bot.team, context.teamOf(report.pieceId));
  }

  public isArchitect(context: BrainContext): boolean {
    return /architekt/i.test(context.bot.name);
  }

  /** Ruhig = kein naher Gegner in Sicht und seit ein paar Sekunden kein Treffer. */
  public isCalm(context: BrainContext, report: SightReport | null, now: number): boolean {
    if (this.lastDamageAt > 0 && now - this.lastDamageAt < FORTIFY_CALM_MS) return false;
    if (!context.target) return true;
    if (!report) return true;
    return !report.visible || report.distance > FORTIFY_CALM_RANGE;
  }
}

// --- Hilfen --------------------------------------------------------------
/** Zufaelliges Patrol-Ziel rund um den Bot (bleibt ein paar Sekunden stehen). */
export function pickPatrolGoal(bot: Player): Vec3Like {
  const angle = Math.random() * Math.PI * 2;
  const radius = 6 + Math.random() * 16;

  return {
    x: Math.max(-GOAL_LIMIT, Math.min(GOAL_LIMIT, bot.x + Math.cos(angle) * radius)),
    y: bot.y,
    z: Math.max(-GOAL_LIMIT, Math.min(GOAL_LIMIT, bot.z + Math.sin(angle) * radius)),
  };
}

/** Richtung zum naechsten Wegpunkt - oder direkt zum Ziel, wenn es keinen Pfad gibt. */
export function pathDirection(path: Vec3Like[] | null, bot: Player, goal: Vec3Like): Vec3Like {
  const waypoint = path && path.length > 0 ? path[0]! : goal;
  return normalize2(waypoint.x - bot.x, waypoint.z - bot.z);
}

export function normalize2(x: number, z: number): Vec3Like {
  const length = Math.hypot(x, z) || 1;
  return { x: x / length, y: 0, z: z / length };
}
