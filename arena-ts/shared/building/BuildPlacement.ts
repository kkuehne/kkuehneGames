/**
 * Bau-Platzierung - die **eine** Wahrheit fuer Client und Server.
 *
 * `computeBuildPlacement()` beantwortet in einem Schritt: welche Zelle, welche
 * Etage, welche Drehung, welche Standhoehe - und damit exakt die Weltkoordinaten
 * von Unter- und Oberkante. Client (Vorschau) und Server (Bauauftrag) rufen
 * dieselbe Funktion mit denselben Eingaben auf; es gibt keine Client-Offsets
 * mehr, die auseinanderlaufen koennen.
 *
 * Regeln (deterministisch, vom Bauteil **unter** dem Spieler aus):
 *
 * | Bauteil unter mir | Bodenplatte | Rampe | Wand |
 * | --- | --- | --- | --- |
 * | Aufwaerts-Rampe (L) | `L + 1` | `L + 1`, gleiche Drehung | eigene Etage |
 * | Abwaerts-Rampe (L) | `L` | `L - 1`, gleiche Drehung | eigene Etage |
 * | Bodenplatte (L) | `L` (Blick ≥ −20°), sonst `L` | `L` hoch, `L - 1` runter | `L` |
 *
 * Auf flachem Raster (Gelaende auf der Etagenbasis) liegen Bodenplatten damit
 * exakt auf `y = gridY * 4`, Waende von `gridY * 4` bis `(gridY + 1) * 4` und
 * Rampen diagonal von `gridY * 4` bis `(gridY + 1) * 4` - ohne Spalt und ohne
 * Versatz.
 */

import {
  GRID_HEIGHT,
  GRID_SIZE,
  getPieceConfig,
  gridBase,
  isGridInsideArena,
  normalizeRotation,
  type BuildPieceType,
} from './BuildingConfig';
import {
  dominantBuildDirection,
  rampDownRotation,
  rampUpRotation,
  wallRotation,
  type BuildAim,
} from './BuildSnapping';

/** Blick nach unten, ab dem eine Abwaerts-Rampe andockt (Grad). */
export const PLACEMENT_DOWN_DEG = 20;

const DEG = Math.PI / 180;

/** Ein Bauteil, wie es unter dem Spieler stehen kann. */
export interface PlacementPiece {
  type: BuildPieceType;
  /** Etage des Bauteils */
  gridY: number;
  rotationY: number;
  /** Standhoehe innerhalb der Etage */
  baseY: number;
}

export interface BuildPlacementInput {
  type: BuildPieceType;
  aim: BuildAim;
  /** Bauteil in einer Zelle (fuer "was steht unter mir") */
  pieceAt?: (gridX: number, gridY: number, gridZ: number) => PlacementPiece | null;
  /** Standhoehe des Gelaendes im Zielfeld (Meter, 0 auf flachem Raster) */
  groundY?: (gridX: number, gridZ: number) => number;
}

export interface BuildPlacement {
  type: BuildPieceType;
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY: number;
  /** Standhoehe innerhalb der Etage (0 auf flachem Raster) */
  baseY: number;
  /** Unterkante in Weltkoordinaten */
  bottom: number;
  /** Oberkante in Weltkoordinaten */
  top: number;
  /** true = haengt eine Etage tiefer (Abwaerts-Rampe an der Kante) */
  descend: boolean;
  /** true = Rampe fuehrt nach unten */
  rampDown: boolean;
  insideArena: boolean;
}

/** Etage, auf der die Fuesse stehen. */
function feetLevelOf(feetY: number): number {
  return Math.floor(feetY / GRID_HEIGHT);
}

/** Bauteil direkt unter den Fuessen (eigene Zelle, eigene oder eine Etage tiefer). */
function pieceUnderFeet(
  input: BuildPlacementInput,
  cellX: number,
  cellZ: number,
  feetLevel: number
): PlacementPiece | null {
  const pieceAt = input.pieceAt;
  if (!pieceAt) return null;

  return (
    pieceAt(cellX, feetLevel, cellZ) ?? pieceAt(cellX, feetLevel - 1, cellZ) ?? null
  );
}

/**
 * Wo landet das gewaehlte Bauteil? (Zelle, Etage, Drehung, Standhoehe)
 */
export function computeBuildPlacement(input: BuildPlacementInput): BuildPlacement {
  const { type, aim } = input;
  const yaw = Math.atan2(Math.sin(aim.yaw), Math.cos(aim.yaw));
  const lookingDown = aim.pitchUp < -PLACEMENT_DOWN_DEG * DEG;

  // Eine Zelle in der Hauptblickrichtung - nie diagonal, nie zwei Zellen.
  const stroke = aim.strokeDirection;
  const step =
    stroke && (stroke.x !== 0 || stroke.z !== 0) ? stroke : dominantBuildDirection(yaw);
  const feetCellX = Math.round(aim.feetX / GRID_SIZE);
  const feetCellZ = Math.round(aim.feetZ / GRID_SIZE);
  const feetLevel = feetLevelOf(aim.feetY);
  const gridX = feetCellX + step.x;
  const gridZ = feetCellZ + step.z;

  const under = pieceUnderFeet(input, feetCellX, feetCellZ, feetLevel);

  let gridY: number;
  let rotationY: number;
  let descend = false;
  let rampDown = false;

  if (type === 'floor') {
    if (under?.type === 'ramp') {
      // Vom Rampenende: oben auf die naechste Etage, unten auf die eigene
      gridY = lookingDown ? under.gridY : under.gridY + 1;
    } else {
      // Von der Platte: sie setzt auf gleicher Etage fort
      gridY = under ? under.gridY : feetLevel;
    }
    rotationY = 0;
  } else if (type === 'ramp') {
    if (under?.type === 'ramp') {
      // Kette: gleiche Drehung, eine Etage hoeher bzw. tiefer
      gridY = lookingDown ? under.gridY - 1 : under.gridY + 1;
      rotationY = under.rotationY;
      descend = lookingDown;
    } else if (under) {
      // Von einer Platte: hoch auf gleicher Etage, runter eine Etage tiefer
      // (Oberkante buendig an der Platte)
      gridY = lookingDown ? under.gridY - 1 : under.gridY;
      rotationY = lookingDown ? rampDownRotation(yaw) : rampUpRotation(yaw);
      descend = lookingDown;
    } else {
      // Freies Gelaende: eigene Etage hinauf, eine Etage tiefer hinunter
      gridY = lookingDown ? feetLevel - 1 : feetLevel;
      rotationY = lookingDown ? rampDownRotation(yaw) : rampUpRotation(yaw);
      descend = lookingDown;
    }
    rampDown = descend;
  } else {
    // Wand: an der Vorderkante der Etage, quer zum Blick
    gridY = under ? under.gridY : feetLevel;
    rotationY = wallRotation(yaw);
  }

  if (gridY < 0) {
    gridY = 0;
    descend = false;
    rampDown = false;
  }

  // Standhoehe: vom Bauteil unter mir uebernehmen (exakte Reihen), sonst aus
  // Gelaende bzw. Spielebene.
  const ground = input.groundY ? input.groundY(gridX, gridZ) : 0;
  const stand = Math.max(ground, aim.feetY);
  const baseY = under
    ? under.baseY
    : Math.max(0, Math.round((stand - gridBase(gridY)) * 1000) / 1000);

  const bottom = gridBase(gridY) + baseY;
  const top = bottom + (type === 'ramp' ? GRID_HEIGHT : getPieceConfig(type).height);

  return {
    type,
    gridX,
    gridY,
    gridZ,
    rotationY: normalizeRotation(rotationY),
    baseY,
    bottom,
    top,
    descend,
    rampDown,
    insideArena: isGridInsideArena(gridX, gridY, gridZ),
  };
}
