import {
  GRID_LIMIT_XZ,
  GRID_LIMIT_Y,
  GRID_SIZE,
  gridBase,
  gridCenter,
  isGridInsideArena,
  normalizeRotation,
  worldToGrid,
  worldToGridHeight,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import type { Vec3Like } from '@arena/shared/config/GameConfig';

/** Takt zwischen zwei Bau-Schritten (ms). */
export const BLUEPRINT_TACT_MS = 220;

export type BlueprintKind = 'TURTLE_BOX' | 'ARCHITEKT_FORTRESS';

export interface BuildStep {
  type: BuildPieceType;
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY: number;
  /** Kurzbezeichnung fuer Logs und Tests */
  label: string;
}

/**
 * Wartetor mitten in einer Sequenz.
 *
 * Der Architekt muss nach Rampe und Stuetzwand erst hochlaufen. Bis er
 * `ready()` erfuellt, liefert der Blueprint keinen weiteren Schritt; nach
 * `timeoutMs` geht es trotzdem weiter, damit ein blockierter Bot nicht ewig
 * wartet.
 */
export interface BuildGate {
  /** So viele Schritte muessen abgegeben sein, bevor das Tor greift */
  afterStep: number;
  /** true = weiterbauen (z. B. Bot ist oben angekommen) */
  ready: (bot: Vec3Like) => boolean;
  timeoutMs: number;
  /** Wohin der Bot waehrend des Wartens laufen soll (Fuss der Rampe) */
  hint: Vec3Like;
}

export interface BuildBlueprintOptions {
  intervalMs?: number;
  gate?: BuildGate;
  /** Zielpunkt oben (Mittelpunkt der Plattform) */
  focus?: Vec3Like;
  /** Route zum Hochlaufen: seitlich vorbei, zum Rampenfuss, dann hinauf */
  climbRoute?: readonly Vec3Like[];
}

/**
 * BuildBlueprint - mehrstufige Bau-Sequenz im 220-ms-Takt.
 *
 * Statt pro Tick eine Einzelwand zu setzen, laeuft hier eine feste Reihenfolge
 * ab. Der Aufrufer fragt `nextStep(now, bot)` und baut, was zurueckkommt;
 * abgelehnte Felder werden einfach uebersprungen (der naechste Schritt kommt
 * beim naechsten Takt).
 */
export class BuildBlueprint {
  public readonly kind: BlueprintKind;
  public readonly steps: readonly BuildStep[];
  public readonly intervalMs: number;
  public readonly gate: BuildGate | null;
  public readonly focus: Vec3Like | null;
  public readonly climbRoute: readonly Vec3Like[] | null;

  private index = 0;
  private started = false;
  private lastStepAt = 0;
  private gateWaitAt = -1;
  private gatePassed = true;
  private waitingForGate = false;

  constructor(
    kind: BlueprintKind,
    steps: readonly BuildStep[],
    intervalMsOrOptions: number | BuildBlueprintOptions = BLUEPRINT_TACT_MS
  ) {
    this.kind = kind;
    this.steps = steps;

    const options: BuildBlueprintOptions =
      typeof intervalMsOrOptions === 'number'
        ? { intervalMs: intervalMsOrOptions }
        : intervalMsOrOptions;

    this.intervalMs = options.intervalMs ?? BLUEPRINT_TACT_MS;
    this.gate = options.gate ?? null;
    this.focus = options.focus ?? null;
    this.climbRoute = options.climbRoute ?? null;
    this.gatePassed = this.gate === null;
  }

  public get done(): boolean {
    return this.index >= this.steps.length;
  }

  /** 0..1 - wie viel der Sequenz schon abgegeben wurde. */
  public get progress(): number {
    if (this.steps.length === 0) return 1;
    return this.index / this.steps.length;
  }

  /** Der Bot muss erst hochlaufen, bevor es weitergeht. */
  public get waiting(): boolean {
    return this.waitingForGate;
  }

  /** Naechster faelliger Schritt oder null (noch nicht faellig / fertig / Tor zu). */
  public nextStep(now: number, bot?: Vec3Like): BuildStep | null {
    if (this.done) return null;
    if (this.started && now - this.lastStepAt < this.intervalMs) return null;

    if (!this.gatePassed && this.gate && this.index === this.gate.afterStep) {
      if (this.gateWaitAt < 0) this.gateWaitAt = now;

      const ready = bot !== undefined && this.gate.ready(bot);
      const timedOut = now - this.gateWaitAt >= this.gate.timeoutMs;

      if (!ready && !timedOut) {
        this.waitingForGate = true;
        return null;
      }

      this.gatePassed = true;
      this.waitingForGate = false;
    }

    this.started = true;
    this.lastStepAt = now;
    const step = this.steps[this.index]!;
    this.index += 1;
    return step;
  }
}

/**
 * TURTLE_BOX - geschlossene 1x1-Schutzbox (vier Waende plus Dach).
 *
 * Letzte Rettung unter 45 HP: der Bot steht in der Zelle, aussen herum
 * entstehen vier Waende, zuletzt das Dach. Fuenf Teile im 220-ms-Takt.
 */
export function createTurtleBox(bot: Vec3Like): BuildBlueprint {
  const gx = worldToGrid(bot.x);
  const gz = worldToGrid(bot.z);
  const gy = worldToGridHeight(bot.y);

  const steps: BuildStep[] = [];

  // Am Arena-Rand laesst sich keine Box schliessen: Waende ausserhalb des
  // Rasters entfallen, statt in die eigene Zelle geklemmt zu werden (sonst
  // steckt der Bot in einer Wand).
  const add = (
    type: BuildPieceType,
    cx: number,
    cy: number,
    cz: number,
    rotationY: number,
    label: string
  ): void => {
    if (!isGridInsideArena(cx, cy, cz)) return;
    if (cx === gx && cz === gz && cy === gy) return;
    steps.push(step(type, cx, cy, cz, rotationY, label));
  };

  add('wall', gx, gy, gz - 1, 90, 'Wand Nord');
  add('wall', gx, gy, gz + 1, 90, 'Wand Sued');
  add('wall', gx - 1, gy, gz, 0, 'Wand West');
  add('wall', gx + 1, gy, gz, 0, 'Wand Ost');
  add('floor', gx, gy + 1, gz, 0, 'Dach');

  return new BuildBlueprint('TURTLE_BOX', steps, {
    focus: { x: gridCenter(gx), y: gridBase(gy + 1), z: gridCenter(gz) },
  });
}

/**
 * ARCHITEKT_FORTRESS - zweistoeckige Festung fuer den Architekten.
 *
 * Reihenfolge:
 * 1-3  drei Stuetzwande (links, rechts, hinten) um die Basis-Zelle
 * 4    Rampe auf der Gegnerseite, hohe Kante zur Basis
 * Tor  der Bot laeuft hoch, weiter erst ab y > 2
 * 5    Boden-Plattform eine Ebene hoeher
 * 6-8  drei Bruestungswaende auf den Stuetzwanden (Aussichtsturm)
 *
 * Die Gegnerseite bleibt oben offen - von dort schiesst der Architekt hinunter.
 */
export function createArchitektFortress(bot: Vec3Like, toward: Vec3Like): BuildBlueprint {
  // Basis so klemmen, dass Stuetzwande und Rampe (eine Zelle ringsum) sicher
  // im Raster liegen - auch wenn der Bot direkt am Arena-Rand steht.
  const gx = clampGrid(worldToGrid(bot.x), GRID_LIMIT_XZ - 1);
  const gz = clampGrid(worldToGrid(bot.z), GRID_LIMIT_XZ - 1);
  const gy = worldToGridHeight(bot.y);

  const dir = chooseDirection(toward, gx, gz);
  const perp = { x: -dir.z, z: dir.x };

  const sideRotation = (offset: { x: number; z: number }): number => (offset.x !== 0 ? 0 : 90);

  const left = { x: gx + perp.x, z: gz + perp.z };
  const right = { x: gx - perp.x, z: gz - perp.z };
  const back = { x: gx - dir.x, z: gz - dir.z };
  const rampCell = { x: gx + dir.x, z: gz + dir.z };

  const bx = gridCenter(gx);
  const bz = gridCenter(gz);
  const footX = bx + dir.x * (GRID_SIZE / 2 + GRID_SIZE + 0.5);
  const footZ = bz + dir.z * (GRID_SIZE / 2 + GRID_SIZE + 0.5);

  const steps: BuildStep[] = [
    step('wall', left.x, gy, left.z, sideRotation(perp), 'Stuetzwand links'),
    step('wall', right.x, gy, right.z, sideRotation(perp), 'Stuetzwand rechts'),
    step('wall', back.x, gy, back.z, sideRotation(dir), 'Stuetzwand hinten'),
    step(
      'ramp',
      rampCell.x,
      gy,
      rampCell.z,
      rampRotation({ x: -dir.x, z: -dir.z }),
      'Rampe nach oben'
    ),
    // --- Tor: hier laeuft der Bot hoch ---
    step('floor', gx, gy + 1, gz, 0, 'Boden-Plattform oben'),
    step('wall', left.x, gy + 1, left.z, sideRotation(perp), 'Bruestung links'),
    step('wall', right.x, gy + 1, right.z, sideRotation(perp), 'Bruestung rechts'),
    step('wall', back.x, gy + 1, back.z, sideRotation(dir), 'Bruestung hinten'),
  ];

  const climbRoute: Vec3Like[] = [
    {
      x: bx + perp.x * 2.8 + dir.x * 2.8,
      y: 0,
      z: bz + perp.z * 2.8 + dir.z * 2.8,
    },
    {
      x: bx + perp.x * 2.8 + dir.x * 6.5,
      y: 0,
      z: bz + perp.z * 2.8 + dir.z * 6.5,
    },
    { x: footX, y: 0, z: footZ },
    { x: bx, y: gridBase(gy + 1), z: bz },
  ];

  return new BuildBlueprint('ARCHITEKT_FORTRESS', steps, {
    gate: {
      afterStep: 4,
      ready: (candidate) => candidate.y > 2,
      timeoutMs: 5000,
      hint: { x: footX, y: 0, z: footZ },
    },
    focus: { x: bx, y: gridBase(gy + 1), z: bz },
    climbRoute,
  });
}

function step(
  type: BuildPieceType,
  gridX: number,
  gridY: number,
  gridZ: number,
  rotationY: number,
  label: string
): BuildStep {
  return {
    type,
    gridX: clampGrid(gridX, GRID_LIMIT_XZ),
    gridY: clampGrid(gridY, GRID_LIMIT_Y, 0),
    gridZ: clampGrid(gridZ, GRID_LIMIT_XZ),
    rotationY: normalizeRotation(rotationY),
    label,
  };
}

function clampGrid(value: number, limit: number, min = -limit): number {
  return Math.max(min, Math.min(limit, Math.round(value)));
}

/** Hauptrichtung als Einheitsvektor in Zellschritten. */
function cardinal(toward: Vec3Like): { x: number; z: number } {
  if (Math.abs(toward.x) >= Math.abs(toward.z)) {
    return { x: toward.x >= 0 ? 1 : -1, z: 0 };
  }
  return { x: 0, z: toward.z >= 0 ? 1 : -1 };
}

/**
 * Richtung der Festung: bevorzugt zum Gegner - aber nur, wenn Rampe und
 * Rampenfuss im Raster bleiben. Sonst die Gegenrichtung oder die Querachse.
 */
function chooseDirection(toward: Vec3Like, gx: number, gz: number): { x: number; z: number } {
  const preferred = cardinal(toward);
  const candidates = [
    preferred,
    { x: -preferred.x, z: -preferred.z },
    { x: preferred.z, z: -preferred.x },
    { x: -preferred.z, z: preferred.x },
  ];

  const bx = gridCenter(gx);
  const bz = gridCenter(gz);
  const footReach = GRID_SIZE / 2 + GRID_SIZE + 0.5;
  const maxFoot = 26;

  for (const dir of candidates) {
    if (!isGridInsideArena(gx + dir.x, 0, gz + dir.z)) continue;
    if (Math.abs(bx + dir.x * footReach) > maxFoot) continue;
    if (Math.abs(bz + dir.z * footReach) > maxFoot) continue;
    return dir;
  }

  return preferred;
}

/**
 * Rampe: hohe Kante zeigt in `highDirection`.
 * Rotation 0 = hoch nach -Z, 90 = hoch nach -X, 180 = hoch nach +Z, 270 = hoch nach +X.
 */
function rampRotation(highDirection: { x: number; z: number }): number {
  if (highDirection.x !== 0) return highDirection.x > 0 ? 270 : 90;
  return highDirection.z > 0 ? 180 : 0;
}
