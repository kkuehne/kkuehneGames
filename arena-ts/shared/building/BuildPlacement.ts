/**
 * Kompatibilitaets-Einstieg fuer die Bau-Platzierung.
 *
 * Die Rechnung liegt vollstaendig in `BuildPlacementSolver.ts` (Socket-Graph,
 * Kanten-Erkennung, Raster). Diese Datei haelt nur die alten Signaturen
 * `computeBuildPlacement({ type, aim, pieceAt, groundY })` und
 * `snapBuildTarget(type, aim, reichweite, nachbarschaft)` am Leben, damit
 * Bots, Bestands-Tests und externe Aufrufer unveraendert weiterlaufen -
 * inklusive der schlanken `pieceAt`-Form ohne Zellkoordinaten.
 *
 * Beide sind reine Weiterleitungen: eine Wahrheit, zwei alte Namen.
 */

import {
  BUILD_AIM_DISTANCE,
  type BuildAim,
  type BuildNeighbourhood,
} from './BuildSnapping';
import type { PlacedPiece } from './BuildingMath';
import {
  solveBuildPlacement,
  type BuildPlacement,
  type BuildPlacementInput,
  type PieceLookup,
  type PlacementPiece,
} from './BuildPlacementSolver';

export type { BuildPlacement, PieceLookup, PlacementPiece };

export interface BuildPlacementInputLegacy {
  type: BuildPlacementInput['type'];
  aim: BuildPlacementInput['aim'];
  /** Bauteil in einer Zelle (fuer "was steht unter mir") */
  pieceAt?: (gridX: number, gridY: number, gridZ: number) => PlacementPiece | null;
  /** Standhoehe des Gelaendes im Zielfeld (Meter, 0 auf flachem Raster) */
  groundY?: (gridX: number, gridZ: number) => number;
}

/** Wo landet das gewaehlte Bauteil? (Zelle, Etage, Drehung, Standhoehe) */
export function computeBuildPlacement(input: BuildPlacementInputLegacy): BuildPlacement {
  return solveBuildPlacement({
    type: input.type,
    aim: input.aim,
    groundY: input.groundY,
    pieceAt: adaptPieceLookup(input.pieceAt),
  });
}

/** `pieceAt` ohne Zellkoordinaten in einen vollen Bauteil-Lookup wandeln. */
function adaptPieceLookup(
  pieceAt: BuildPlacementInputLegacy['pieceAt']
): PieceLookup | undefined {
  if (!pieceAt) return undefined;

  return (gridX, gridY, gridZ): PlacedPiece | null => {
    const piece = pieceAt(gridX, gridY, gridZ);
    return piece
      ? {
          type: piece.type,
          gridX,
          gridY: piece.gridY,
          gridZ,
          rotationY: piece.rotationY,
          baseY: piece.baseY,
        }
      : null;
  };
}

/** Einrast-Ergebnis im alten, schlanken Format (Bots, Bestands-Tests). */
export interface SnappedBuildTarget {
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY: number | null;
  rampDown: boolean;
  descend: boolean;
  baseY?: number;
  insideArena: boolean;
  aimX: number;
  aimY: number;
  aimZ: number;
}

/** Abfrage "was steht in dieser Zelle" aus einer alten Nachbarschaft bauen. */
function lookupFromNeighbourhood(neighbourhood?: BuildNeighbourhood): PieceLookup | undefined {
  if (!neighbourhood) return undefined;

  if (neighbourhood.pieceAt) {
    const pieceAt = neighbourhood.pieceAt;
    return (gridX, gridY, gridZ) => {
      const piece = pieceAt(gridX, gridY, gridZ);
      return piece
        ? {
            type: piece.type,
            gridX,
            gridY: piece.gridY,
            gridZ,
            rotationY: piece.rotationY,
            baseY: piece.baseY,
          }
        : null;
    };
  }

  if (neighbourhood.rampAt) {
    const rampAt = neighbourhood.rampAt;
    return (gridX, gridY, gridZ) => {
      const ramp = rampAt(gridX, gridZ);
      if (!ramp || ramp.level !== gridY) return null;
      return {
        type: 'ramp',
        gridX,
        gridY: ramp.level,
        gridZ,
        rotationY: ramp.rotationY,
        baseY: ramp.baseY,
      };
    };
  }

  return undefined;
}

/**
 * Schlankes Einrasten fuer Aufrufer ohne Bauteil-Welt.
 *
 * Rechnet denselben Solver, liefert aber nur Feld, Etage, Drehung und die
 * Flags - die Form, die Bots und die Bestands-Tests erwarten.
 */
export function snapBuildTarget(
  pieceType: BuildPlacementInput['type'],
  aim: BuildAim,
  aimDistance: number = BUILD_AIM_DISTANCE,
  neighbourhood?: BuildNeighbourhood
): SnappedBuildTarget {
  const placement = solveBuildPlacement({
    type: pieceType,
    aim,
    aimDistance,
    pieceAt: lookupFromNeighbourhood(neighbourhood),
    rampLevelAt: neighbourhood?.rampLevelAt,
  });

  return {
    gridX: placement.gridX,
    gridY: placement.gridY,
    gridZ: placement.gridZ,
    rotationY: pieceType === 'floor' ? null : placement.rotationY,
    rampDown: placement.rampDown,
    descend: placement.descend,
    baseY: placement.baseY,
    insideArena: placement.insideArena,
    aimX: placement.aimX,
    aimY: placement.aimY,
    aimZ: placement.aimZ,
  };
}
