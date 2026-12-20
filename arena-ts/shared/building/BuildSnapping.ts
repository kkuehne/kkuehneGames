/**
 * Bau-Snapping - die eine Wahrheit fuer Client und Server.
 *
 * Client (BuildController/BuildPreview) und Server (BuildingSystem) rufen exakt
 * dieselbe Funktion auf. Der Client schickt seinen Blickwinkel mit, der Server
 * rechnet daraus das Feld neu - so kann Vorschau und echtes Bauteil nicht
 * auseinanderlaufen.
 *
 * Der Zielpunkt ist ein 3D-Punkt: von der Augenhöhe aus entlang des Blickvektors
 * (inklusive Neigung) etwa 3,8 m voraus. Bei Bodenplatten zaehlt die Hoehe des
 * Punktes, bei Waenden und Rampen bleibt es bei der eigenen Fussebene.
 *
 * Neigungskonvention: `pitchUp` ist in RAD und **positiv nach oben** (Blick nach
 * unten ist negativ). `InputController.pitch` zaehlt umgekehrt (positiv nach
 * unten) und wird erst an der Grenze zu diesem Modul umgedreht.
 */

import { CAMERA } from '../config/GameConfig';
import {
  GRID_HEIGHT,
  isGridInsideArena,
  worldToGrid,
  worldToGridHeight,
  type BuildPieceType,
} from './BuildingConfig';

/** Abstand des Bau-Zielpunkts vor dem Auge, entlang des 3D-Blicks. */
export const BUILD_AIM_DISTANCE = 3.8;

/** Steiler Blick nach unten: Bodenplatte faengt auf der Ebene unter den Fuessen. */
export const FLOOR_STEEP_DOWN_DEG = 35;

/** Blick nach oben: Bodenplatte rastet mindestens eine Etage hoeher ein. */
export const FLOOR_LOOK_UP_DEG = 25;

/**
 * Wie weit die vom Client gemeldete Fussposition von der Serversicht abweichen
 * darf, damit der Server sie fuer das Snapping uebernimmt. Innerhalb dieser
 * Toleranz ist die Vorschau exakt das, was gebaut wird; darueber gilt die
 * Serverposition (kein Bauen aus der Ferne).
 */
export const BUILD_AIM_TRUST_RADIUS = 2.5;

const DEG = Math.PI / 180;
const STEEP_DOWN_RAD = FLOOR_STEEP_DOWN_DEG * DEG;
const LOOK_UP_RAD = FLOOR_LOOK_UP_DEG * DEG;
const HALF_PI = Math.PI / 2;

export interface BuildAim {
  /** Fusspunkt des Spielers in Weltkoordinaten */
  feetX: number;
  feetY: number;
  feetZ: number;
  /** Gierwinkel in rad, 0 = -Z (Spielkonvention) */
  yaw: number;
  /** Neigung in rad, positiv = nach oben */
  pitchUp: number;
}

export interface SnappedBuildTarget {
  gridX: number;
  gridY: number;
  gridZ: number;
  insideArena: boolean;
  /** 3D-Zielpunkt vor dem Einrasten (Augen + Blick * BUILD_AIM_DISTANCE) */
  aimX: number;
  aimY: number;
  aimZ: number;
}

/** Augenhoehe ueber den Fuessen - fuer Client und Server derselbe Wert. */
export function buildEyeHeight(): number {
  return CAMERA.firstPerson.eyeHeight;
}

/** Blickvektor (normiert) aus Gier- und Neigungswinkel. */
export function buildLookDirection(yaw: number, pitchUp: number): {
  x: number;
  y: number;
  z: number;
} {
  const horizontal = Math.cos(pitchUp);
  return {
    x: -Math.sin(yaw) * horizontal,
    y: Math.sin(pitchUp),
    z: -Math.cos(yaw) * horizontal,
  };
}

/** Etage, in der die Fuesse stehen (deren Basis liegt unter den Fuessen). */
export function feetLevelOf(feetY: number): number {
  return worldToGridHeight(feetY);
}

/**
 * Etage einer Bodenplatte aus dem 3D-Zielpunkt.
 *
 * - flacher Blick: naechstgelegene Etage (`Math.round`)
 * - steil nach unten (< -35 Grad): Etage unter den Fuessen (Abfangen im Fall)
 * - nach oben (> +25 Grad): mindestens eine Etage ueber den Fuessen
 */
export function floorLevelForAim(pitchUp: number, aimY: number, feetY: number): number {
  const feetLevel = feetLevelOf(feetY);

  if (pitchUp <= -STEEP_DOWN_RAD) return feetLevel;

  const nearest = Math.round(aimY / GRID_HEIGHT);
  if (pitchUp >= LOOK_UP_RAD) return Math.max(nearest, feetLevel + 1);

  return nearest;
}

function wrapAngle(value: number): number {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Feld, in das gebaut wird - dieselbe Rechnung fuer Vorschau und Server.
 *
 * Bodenplatten folgen dem 3D-Blick (waagerecht also 3,8 m * cos(pitch)); Waende
 * und Rampen bleiben wie bisher eine Zelle vor der Figur auf der eigenen
 * Fussebene, damit ein flacher Blick nach unten sie nicht in die eigene Zelle
 * zieht.
 */
export function snapBuildTarget(
  pieceType: BuildPieceType,
  aim: BuildAim,
  /** Reichweite des Zielpunkts in Metern (Bau-Rucksack: +2 m) */
  aimDistance: number = BUILD_AIM_DISTANCE
): SnappedBuildTarget {
  const yaw = wrapAngle(aim.yaw);
  const pitchUp = clamp(aim.pitchUp, -HALF_PI, HALF_PI);
  const reach = clamp(aimDistance, 1, 12);

  const eyeX = aim.feetX;
  const eyeY = aim.feetY + buildEyeHeight();
  const eyeZ = aim.feetZ;

  const direction = buildLookDirection(yaw, pitchUp);

  const aimX = eyeX + direction.x * reach;
  const aimY = eyeY + direction.y * reach;
  const aimZ = eyeZ + direction.z * reach;

  let gridX: number;
  let gridY: number;
  let gridZ: number;

  if (pieceType === 'floor') {
    gridX = worldToGrid(aimX);
    gridZ = worldToGrid(aimZ);
    gridY = floorLevelForAim(pitchUp, aimY, aim.feetY);
  } else {
    // Waende und Rampen: waagerecht volle Reichweite, Hoehe = eigene Fussebene
    const horizontalX = -Math.sin(yaw) * reach;
    const horizontalZ = -Math.cos(yaw) * reach;
    gridX = worldToGrid(aim.feetX + horizontalX);
    gridZ = worldToGrid(aim.feetZ + horizontalZ);
    gridY = feetLevelOf(aim.feetY);
  }

  return {
    gridX,
    gridY,
    gridZ,
    insideArena: isGridInsideArena(gridX, gridY, gridZ),
    aimX,
    aimY,
    aimZ,
  };
}

/**
 * Blickdaten gegen die Serversicht abgleichen.
 *
 * Der Client rechnet mit seiner vorausberechneten Position. Solange die nah an
 * der autoritativen Position liegt, wird sie uebernommen - dann ist das gebaute
 * Feld exakt das der Vorschau. Weicht sie weit ab (Teleport-Versuch, alte
 * Nachricht), gilt die Serverposition.
 */
export function alignBuildAim(
  aim: BuildAim,
  authoritative: { x: number; y: number; z: number }
): BuildAim {
  const drift = Math.hypot(aim.feetX - authoritative.x, aim.feetZ - authoritative.z);
  const heightDrift = Math.abs(aim.feetY - authoritative.y);

  if (drift <= BUILD_AIM_TRUST_RADIUS && heightDrift <= BUILD_AIM_TRUST_RADIUS) return aim;

  return {
    ...aim,
    feetX: authoritative.x,
    feetY: authoritative.y,
    feetZ: authoritative.z,
  };
}

/** Blickdaten aus einer Netzwerknachricht pruefen und begradigen. */
export function normalizeBuildAim(raw: unknown): BuildAim | null {
  if (!raw || typeof raw !== 'object') return null;

  const value = raw as Partial<BuildAim>;
  const numbers = [value.feetX, value.feetY, value.feetZ, value.yaw, value.pitchUp];
  if (!numbers.every((entry) => typeof entry === 'number' && Number.isFinite(entry))) return null;

  return {
    feetX: value.feetX as number,
    feetY: value.feetY as number,
    feetZ: value.feetZ as number,
    yaw: wrapAngle(value.yaw as number),
    pitchUp: clamp(value.pitchUp as number, -HALF_PI, HALF_PI),
  };
}

/** Grad in die Neigungskonvention dieses Moduls umrechnen (positiv = oben). */
export function degreesToPitchUp(degrees: number): number {
  return degrees * DEG;
}
