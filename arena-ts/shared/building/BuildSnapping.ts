/**
 * Bau-Snapping - Blickdaten und Ausrichtung fuer Client und Server.
 *
 * Dieses Modul beschreibt **wohin der Spieler schaut**: Augenpunkt, Zielpunkt,
 * Etagenrundung, Kanten-Drehungen, Raster-Hysterese und die Blickdaten, die
 * ueber die Leitung gehen. Die Entscheidung "welches Feld, welche Etage, an
 * welchem Socket" faellt in `BuildPlacementSolver.ts` - dort, und nur dort,
 * liegt die eine Wahrheit fuer Vorschau (Client) und Bauauftrag (Server).
 *
 * Neigungskonvention: `pitchUp` ist in RAD und **positiv nach oben** (Blick nach
 * unten ist negativ). `InputController.pitch` zaehlt umgekehrt (positiv nach
 * unten) und wird erst an der Grenze zu diesem Modul umgedreht.
 */

import { CAMERA } from '../config/GameConfig';
import {
  GRID_HEIGHT,
  GRID_SIZE,
  worldToGridHeight,
  type BuildPieceType,
} from './BuildingConfig';
import { rampHighDirection } from './BuildingMath.ts';

export { rampHighDirection };

/** Abstand des Bau-Zielpunkts vor dem Auge, entlang des 3D-Blicks. */
export const BUILD_AIM_DISTANCE = 3.8;

/**
 * Raster-Hysterese in Metern.
 *
 * Ein Feld reicht 4 m; umgeschaltet wird erst, wenn der Zielpunkt diesen
 * Abstand **hinter** der Rasterlinie liegt. Kleinste Maus- oder Laufbewegungen
 * an der Kante lassen die Vorschau damit stehen, statt zwischen zwei
 * Nachbarfeldern zu flattern.
 */
export const SNAP_HYSTERESIS = 0.35;

/** Steiler Blick nach unten: Bodenplatte faengt auf der Ebene unter den Fuessen. */
export const FLOOR_STEEP_DOWN_DEG = 35;

/** Blick nach oben: Bodenplatte rastet mindestens eine Etage hoeher ein. */
export const FLOOR_LOOK_UP_DEG = 25;

/**
 * Blick nach oben, ab dem eine gewaehlte Bodenplatte als **Dach** einrastet
 * (Grad). Ueber einer Wand liegt der Dach-Socket auf `baseY + 4,0 m`; wer
 * steiler als 30 Grad nach oben schaut, will das Dach schliessen.
 */
export const ROOF_LOOK_UP_DEG = 30;

/**
 * Steiler Blick nach unten (< -30 Grad): an einer Abbruchkante rastet eine
 * Rampe eine Etage tiefer ein und zeigt mit der hohen Kante zum Spieler -
 * sie fuehrt also nach vorn hinunter.
 */
export const RAMP_DOWN_DEG = 30;

/**
 * Blick nach unten, ab dem eine Rampe **zwingend** hinunterfuehrt (Grad).
 *
 * Rampen sind der Abgang: wer nach unten schaut, will runter. Deshalb liegt
 * ihre Schwelle niedriger als die der Abbruchkante und sie braucht keinen
 * festen Stand - eine nach oben zeigende Rampe beim Blick nach unten war genau
 * der Fehler.
 */
export const RAMP_DESCEND_DEG = 25;

/**
 * Bis zu diesem Blick nach unten gilt "ich baue weiter hoch" (Grad).
 *
 * Wer auf einer Aufwaerts-Rampe steht und nicht deutlich nach unten schaut,
 * will die naechste Rampe darueber setzen (Socket `ramp-top`).
 */
export const RAMP_CHAIN_UP_DEG = 15;

/**
 * Blick nach unten, ab dem die naechste Rampe an den unteren Kanten-Socket
 * andockt (Grad).
 */
export const RAMP_CHAIN_DOWN_DEG = 20;

/**
 * So weit muss der Spieler eine Rampe hinauf- bzw. hinabgelaufen sein, damit
 * die Kette deterministisch anschliesst (Anteil der Rampenlaenge).
 */
export const RAMP_CHAIN_PROGRESS = 0.35;

/**
 * So nah muss der Spieler an der Rampenoberkante stehen, damit eine Bodenplatte
 * ueber der Rampe auf der naechsten Etage einrastet (Meter).
 */
export const RAMP_TOP_TOLERANCE = 1.25;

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
export const HALF_PI = Math.PI / 2;

export interface BuildAim {
  /** Fusspunkt des Spielers in Weltkoordinaten */
  feetX: number;
  feetY: number;
  feetZ: number;
  /** Gierwinkel in rad, 0 = -Z (Spielkonvention) */
  yaw: number;
  /** Neigung in rad, positiv = nach oben */
  pitchUp: number;
  /**
   * Steht der Spieler auf festem Grund?
   *
   * Nur dann baut ein steiler Blick nach unten **runter** (eine Etage tiefer
   * an der Kante). Im Fall bleibt es beim Abfangen auf der eigenen Etage -
   * eine Platte unter den Fuessen soll den Sturz stoppen, nicht verlaengern.
   */
  grounded?: boolean;
  /**
   * Ausdruecklicher Wunsch runterzubauen (vom Client mit Hysterese gesetzt).
   *
   * Der Client entscheidet einmal pro Frame, ob er an der Kante runterbaut,
   * statt bei jedem Grad um die Schwelle zu springen - sonst zittert die
   * Vorschau zwischen zwei Etagen. Der Server rechnet mit demselben Wert
   * dasselbe Feld.
   */
  descend?: boolean;
  /**
   * Zelle der letzten Vorschau - Basis der Raster-Hysterese.
   *
   * Liegt der Zielpunkt nur knapp hinter einer Rasterlinie, bleibt es bei
   * dieser Zelle, statt bei jeder Mikro-Bewegung ins Nachbarfeld zu springen.
   * Der Server rechnet mit demselben Wert, damit Vorschau und Bauteil
   * zusammenbleiben.
   */
  snapFrom?: { gridX: number; gridZ: number };
  /**
   * Haupt-Baurichtung des laufenden Zugs (nur eine Achse, -1/0/1).
   *
   * Waende und Rampen richten sich danach aus, solange die rechte Maustaste
   * gedrueckt ist - so wandert die Zielzelle in einer geraden Reihe weiter,
   * statt bei einer kleinen Drehung seitlich zu kippen.
   */
  strokeDirection?: { x: number; z: number };
}

/**
 * Nachbarschaft des Zielfeldes - Zusatzwissen fuer das Einrasten.
 *
 * Der reine Blickpunkt weiss nicht, ob unter den Fuessen eine Rampe steht.
 * Client und Server fuellen diese Abfrage aus ihrer Bauteil-Liste, damit die
 * naechste Rampe bzw. Bodenplatte am Rampen-Socket landet. Neu ist `pieceAt`:
 * damit fragt der Solver den Socket-Graph direkt.
 */
export interface BuildNeighbourhood {
  /** Bauteil in einer Zelle (bevorzugt - Socket-Graph) */
  pieceAt?: (
    gridX: number,
    gridY: number,
    gridZ: number
  ) => { type: BuildPieceType; gridY: number; rotationY: number; baseY: number } | null;
  /** Etage einer Rampe in dieser Saeule (null = keine Rampe) */
  rampLevelAt?: (gridX: number, gridZ: number) => number | null;
  /** Rampe in dieser Zelle mit Drehung und Standhoehe. */
  rampAt?: (
    gridX: number,
    gridZ: number
  ) => { level: number; rotationY: number; baseY: number } | null;
}

/** Augenhoehe ueber den Fuessen - fuer Client und Server derselbe Wert. */
export function buildEyeHeight(): number {
  return CAMERA.firstPerson.eyeHeight;
}

/** Blickvektor (normiert) aus Gier- und Neigungswinkel. */
export function buildLookDirection(
  yaw: number,
  pitchUp: number
): {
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

export function wrapAngle(value: number): number {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

export function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Drehung fuer eine Rampe, die nach vorn hinunterfuehrt.
 *
 * Die hohe Kante zeigt zum Spieler (also entgegen dem Blick), die niedrige
 * Kante nach vorn. Konvention wie im Modell: 0 = hoch nach -Z, 90 = hoch nach
 * -X, 180 = hoch nach +Z, 270 = hoch nach +X.
 */
export function rampDownRotation(yaw: number): number {
  return rampHighRotationOf({ x: Math.sin(yaw), z: Math.cos(yaw) });
}

/**
 * Drehung fuer eine Rampe, die nach vorn hinauffuehrt (Normalfall).
 *
 * Die hohe Kante liegt vor dem Spieler: man laeuft von der niedrigen Kante vor
 * den Fuessen hinauf. Damit braucht reines Maus-Bauen keine Dreh-Taste mehr -
 * die Rampe steht immer in Laufrichtung.
 */
export function rampUpRotation(yaw: number): number {
  // Hoch nach vorn = hoch entgegen der Blickrichtung der Abwaerts-Rampe
  return rampDownRotation(yaw + Math.PI);
}

/** Drehung zu einer Richtung der hohen Rampenkante. */
function rampHighRotationOf(direction: { x: number; z: number }): number {
  if (Math.abs(direction.x) >= Math.abs(direction.z)) return direction.x > 0 ? 270 : 90;
  return direction.z > 0 ? 180 : 0;
}

/**
 * Drehung fuer eine Wand, die **auf der Kante vor dem Spieler** steht.
 *
 * Die Wand ist 4,00 m lang, 4,00 m hoch und 0,28 m duenn; sie liegt auf der
 * Zellkante, 2,00 m von der Zellmitte entfernt (siehe `wallEdgeOffset`).
 * Gebaut wird sie in der Zelle voraus, auf deren **naechster** Kante - also
 * auf der Kante, die dem Spieler zugewandt ist. Die Drehung ist damit die
 * Richtung dieser Kante: 0 = -Z, 90 = -X, 180 = +Z, 270 = +X.
 *
 * Vier Waende ringsum (je einmal in jede Himmelsrichtung) bilden zusammen mit
 * Boden und Dach eine dichte 1x1-Box - die Wand steht nie "irgendwo im Feld".
 */
export function wallRotation(yaw: number): number {
  const degrees = Math.round((wrapAngle(yaw) * 180) / Math.PI / 90) * 90;
  return ((degrees + 180) % 360 + 360) % 360;
}

/**
 * Waagerechte Rasterzelle mit **Hysterese**.
 *
 * Ohne sie springt die Vorschau an einer Rasterlinie bei jeder Mikro-Bewegung
 * ins Nachbarfeld ("flattern"). Mit ihr gilt: eine neue Zelle wird erst
 * genommen, wenn der Punkt mindestens `hysteresis` Meter hinter der Linie
 * liegt; sonst bleibt es bei der bisherigen Zelle (`previous`).
 *
 * Ein Sprung um zwei oder mehr Zellen (Teleport, neuer Blick) wird immer
 * uebernommen - die Hysterese bremst nur den Nachbarn.
 */
export function worldToGridHysteresis(
  value: number,
  previous: number | null | undefined,
  hysteresis: number = SNAP_HYSTERESIS
): number {
  const raw = Math.round(value / GRID_SIZE);
  if (previous === null || previous === undefined || !Number.isFinite(previous)) return raw;
  if (raw === previous) return raw;
  if (Math.abs(raw - previous) > 1) return raw;

  // Linie zwischen den beiden Zellen: Mitte zwischen den Mittelpunkten
  const boundary = (Math.max(raw, previous) - 0.5) * GRID_SIZE;
  const distance = raw > previous ? value - boundary : boundary - value;

  return distance >= hysteresis ? raw : previous;
}

/**
 * Haupt-Baurichtung einer Blickrichtung (nur eine Achse, -1/0/1).
 *
 * Waende und Rampen wandern damit in einer geraden Reihe, solange die rechte
 * Maustaste gedrueckt ist - eine kleine Drehung kippt die Zielzelle nicht
 * seitlich weg.
 */
export function dominantBuildDirection(yaw: number): { x: number; z: number } {
  const forwardX = -Math.sin(yaw);
  const forwardZ = -Math.cos(yaw);

  if (Math.abs(forwardX) >= Math.abs(forwardZ)) return { x: Math.sign(forwardX), z: 0 };
  return { x: 0, z: Math.sign(forwardZ) };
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
    pitchUp: clampValue(value.pitchUp as number, -HALF_PI, HALF_PI),
    // Runterbauen braucht festen Grund - der Client schickt das mit.
    grounded: value.grounded === true,
    // Ausdrueckliche Entscheidung des Clients (Hysterese gegen Zittern)
    descend:
      value.descend === true ? true : value.descend === false ? false : undefined,
    // Zelle der letzten Vorschau (Raster-Hysterese) - nur ganze Zahlen
    snapFrom:
      value.snapFrom &&
      Number.isFinite(value.snapFrom.gridX) &&
      Number.isFinite(value.snapFrom.gridZ)
        ? {
            gridX: Math.round(value.snapFrom.gridX as number),
            gridZ: Math.round(value.snapFrom.gridZ as number),
          }
        : undefined,
    // Haupt-Baurichtung des Zugs: nur eine Achse, -1/0/1
    strokeDirection:
      value.strokeDirection &&
      Number.isFinite(value.strokeDirection.x) &&
      Number.isFinite(value.strokeDirection.z)
        ? {
            x: Math.sign(value.strokeDirection.x as number),
            z: Math.sign(value.strokeDirection.z as number),
          }
        : undefined,
  };
}

/** Grad in die Neigungskonvention dieses Moduls umrechnen (positiv = oben). */
export function degreesToPitchUp(degrees: number): number {
  return degrees * DEG;
}
