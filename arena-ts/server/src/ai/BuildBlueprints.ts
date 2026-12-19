import {
  GRID_LIMIT_XZ,
  GRID_LIMIT_Y,
  normalizeRotation,
  worldToGrid,
  worldToGridHeight,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import type { Vec3Like } from '@arena/shared/config/GameConfig';

/** Takt zwischen zwei Bau-Schritten (ms). */
export const BLUEPRINT_TACT_MS = 250;

export type BlueprintKind = 'DEFENSIVE_BOX' | 'HIGHGROUND_RAMP';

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
 * BuildBlueprint - mehrstufige Bau-Sequenz.
 *
 * Statt pro Tick eine Einzelwand zu setzen, laeuft hier eine feste Reihenfolge
 * im 250-ms-Takt ab. Der Aufrufer fragt `nextStep(now)` und baut, was
 * zurueckkommt; abgelehnte Felder werden einfach uebersprungen (der naechste
 * Schritt kommt beim naechsten Takt).
 */
export class BuildBlueprint {
  public readonly kind: BlueprintKind;
  public readonly steps: readonly BuildStep[];
  public readonly intervalMs: number;

  private index = 0;
  private started = false;
  private lastStepAt = 0;

  constructor(kind: BlueprintKind, steps: readonly BuildStep[], intervalMs = BLUEPRINT_TACT_MS) {
    this.kind = kind;
    this.steps = steps;
    this.intervalMs = intervalMs;
  }

  public get done(): boolean {
    return this.index >= this.steps.length;
  }

  /** 0..1 - wie viel der Sequenz schon abgegeben wurde. */
  public get progress(): number {
    if (this.steps.length === 0) return 1;
    return this.index / this.steps.length;
  }

  /** Naechster faelliger Schritt oder null (noch nicht faellig / fertig). */
  public nextStep(now: number): BuildStep | null {
    if (this.done) return null;
    if (this.started && now - this.lastStepAt < this.intervalMs) return null;

    this.started = true;
    this.lastStepAt = now;
    const step = this.steps[this.index]!;
    this.index += 1;
    return step;
  }
}

/**
 * Defensiv-Kasten: Boden, zwei Seitenwaende, Frontwand, Dach.
 * Reihenfolge bewusst so, dass zuerst etwas unter den Fuessen liegt.
 */
export function createDefensiveBox(bot: Vec3Like, toward: Vec3Like): BuildBlueprint {
  const gx = worldToGrid(bot.x);
  const gz = worldToGrid(bot.z);
  const gy = worldToGridHeight(bot.y);

  const alongX = Math.abs(toward.x) >= Math.abs(toward.z);
  const sign = (alongX ? Math.sign(toward.x) : Math.sign(toward.z)) || 1;

  const steps: BuildStep[] = [
    step('floor', gx, gy, gz, 0, 'Boden'),
  ];

  if (alongX) {
    steps.push(
      step('wall', gx, gy, gz - 1, 90, 'Wand links'),
      step('wall', gx, gy, gz + 1, 90, 'Wand rechts')
    );
  } else {
    steps.push(
      step('wall', gx - 1, gy, gz, 0, 'Wand links'),
      step('wall', gx + 1, gy, gz, 0, 'Wand rechts')
    );
  }

  steps.push(
    alongX
      ? step('wall', gx + sign, gy, gz, 0, 'Wand vorne')
      : step('wall', gx, gy, gz + sign, 90, 'Wand vorne')
  );

  steps.push(step('floor', gx, gy + 1, gz, 0, 'Dach'));

  return new BuildBlueprint('DEFENSIVE_BOX', steps);
}

/**
 * Hochgrund: Rampe in Richtung Gegner und Deckungswand auf der Hoehe.
 * Nur fuer den Architekten-Bot gedacht.
 */
export function createHighgroundRamp(bot: Vec3Like, toward: Vec3Like): BuildBlueprint {
  const gx = worldToGrid(bot.x);
  const gz = worldToGrid(bot.z);
  const gy = worldToGridHeight(bot.y);

  const alongX = Math.abs(toward.x) >= Math.abs(toward.z);
  const dirX = alongX ? Math.sign(toward.x) || 1 : 0;
  const dirZ = alongX ? 0 : Math.sign(toward.z) || 1;

  const steps: BuildStep[] = [
    step('ramp', gx + dirX, gy, gz + dirZ, rampRotation(toward), 'Rampe'),
    step('wall', gx + dirX * 2, gy + 1, gz + dirZ * 2, wallRotation(toward), 'Deckungswand oben'),
  ];

  return new BuildBlueprint('HIGHGROUND_RAMP', steps);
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

/**
 * Rampe: hohe Kante zeigt vom Bot weg.
 * Rotation 0 = hoch nach -Z, 90 = hoch nach -X, 180 = hoch nach +Z, 270 = hoch nach +X.
 */
function rampRotation(toward: Vec3Like): number {
  if (Math.abs(toward.x) >= Math.abs(toward.z)) return toward.x > 0 ? 270 : 90;
  return toward.z > 0 ? 180 : 0;
}

/** Wand steht quer zur Richtung: bei X-Richtung duenn in X, sonst duenn in Z. */
function wallRotation(toward: Vec3Like): number {
  return Math.abs(toward.x) >= Math.abs(toward.z) ? 0 : 90;
}
