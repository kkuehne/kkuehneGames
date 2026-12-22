/**
 * Bau-Platzierung - die **eine** Wahrheit fuer Client und Server.
 *
 * `solveBuildPlacement()` liefert Zelle, Etage, Drehung und Standhoehe - also
 * exakt die Weltkoordinaten von Unter- und Oberkante. Client (BuildController)
 * und Server (BuildingSystem) rufen dieselbe Funktion mit denselben Eingaben.
 *
 * Reihenfolge: 1. Socket (Rampe/Plattenkante/Dach) - 2. Kante (Festung, Hang)
 * - 3. Raster (Bodenplatte folgt dem Blick, Wand/Rampe eine Zelle voraus).
 */

import {
  FLOOR_THICKNESS,
  GRID_HEIGHT,
  GRID_SIZE,
  getPieceConfig,
  gridBase,
  isGridInsideArena,
  normalizeRotation,
  worldToGrid,
  type BuildPieceType,
} from './BuildingConfig';import {
  BUILD_AIM_DISTANCE,
  HALF_PI,
  RAMP_CHAIN_DOWN_DEG,
  RAMP_CHAIN_PROGRESS,
  RAMP_CHAIN_UP_DEG,
  RAMP_DESCEND_DEG,
  RAMP_DOWN_DEG,
  RAMP_TOP_TOLERANCE,
  ROOF_LOOK_UP_DEG,
  buildEyeHeight,
  buildLookDirection,
  clampValue,
  dominantBuildDirection,
  feetLevelOf,
  floorLevelForAim,
  rampDownRotation,
  rampUpRotation,
  wallRotation,
  worldToGridHysteresis,
  wrapAngle,
  type BuildAim,
  type BuildNeighbourhood,
} from './BuildSnapping';
import { rampHighRotation, pieceSurfaceHeight, type PlacedPiece } from './BuildingMath';
import {
  BuildSocketGraph,
  rampWalkProgress,
  socketTargetFor,
  type BuildSocket,
} from './BuildSocketGraph';
import { detectSurfaceEdge, foundationDepthFor, type SurfaceEdge } from './SurfaceEdgeDetector';

/** Blick nach unten, ab dem eine Abwaerts-Rampe andockt (Grad). */
export const PLACEMENT_DOWN_DEG = 20;

const DEG = Math.PI / 180;
const CHAIN_UP_RAD = RAMP_CHAIN_UP_DEG * DEG;
const CHAIN_DOWN_RAD = RAMP_CHAIN_DOWN_DEG * DEG;
const RAMP_DESCEND_RAD = RAMP_DESCEND_DEG * DEG;
const RAMP_DOWN_RAD = RAMP_DOWN_DEG * DEG;
const ROOF_RAD = ROOF_LOOK_UP_DEG * DEG;

/** Ein Bauteil, wie es unter dem Spieler stehen kann. */
export interface PlacementPiece {
  type: BuildPieceType;
  /** Etage des Bauteils */
  gridY: number;
  rotationY: number;
  /** Standhoehe innerhalb der Etage */
  baseY: number;
}

/** Abfrage "was steht in dieser Zelle" (Client: Schema, Server: Bauteil-Map). */
export type PieceLookup = (gridX: number, gridY: number, gridZ: number) => PlacedPiece | null;

export interface BuildPlacementInput {
  type: BuildPieceType;
  aim: BuildAim;
  /** Bauteil in einer Zelle (Socket-Graph, "was steht unter mir") */
  pieceAt?: PieceLookup;
  /** Gelaende im Zielfeld (Etagenbasis, Meter) und statisches Bauwerk (Welt) */
  groundY?: (gridX: number, gridZ: number) => number;
  surfaceAt?: (x: number, z: number) => number | null;
  /** Reichweite des Zielpunkts in Metern (Bau-Rucksack: +2 m) */
  aimDistance?: number;
  /** Nur Etage einer Rampe in einer Saeule (Aufrufer ohne `pieceAt`). */
  rampLevelAt?: (gridX: number, gridZ: number) => number | null;
}

export interface BuildPlacement {
  type: BuildPieceType;
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY: number;
  /** Standhoehe in der Etage, Unter-/Oberkante in Weltkoordinaten */
  baseY: number;
  bottom: number;
  top: number;
  /** Verankerung an einer Kante (0,25-m-Raster), wird als `baseY` vererbt */
  anchorY?: number;
  /** true = haengt eine Etage tiefer, Rampe fuehrt nach unten, rastet als Dach */
  descend: boolean;
  rampDown: boolean;
  roof: boolean;
  /** Socket, der den Anschluss bestimmt hat (null = freies Raster) */
  socket: BuildSocket['role'] | null;
  /** Fundament-Tiefe nach unten (1,2 m auf freiem Hang, sonst 0) */
  foundation: number;
  /** Kante, an der das Teil ausgerichtet wurde (null = keine) */
  edge: SurfaceEdge | null;
  insideArena: boolean;
  /** 3D-Zielpunkt vor dem Einrasten (Augen + Blick * Reichweite) */
  aimX: number;
  aimY: number;
  aimZ: number;
}

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}
/** Auf 0,25 m runden (Kanten-Raster der Kartenbauwerke). */
function roundQuarter(value: number): number {
  return Math.round(value * 4) / 4;
}

/**
 * Bauteil unter den Fuessen - gesucht ueber die Standhoehe, weil `pieceAt` auf
 * der Zellgrenze (Mauer-/Rampenkante) mehrdeutig ist.
 */
function standPieceUnder(lookup: PieceLookup, aim: BuildAim, feetLevel: number): PlacedPiece | null {
  const cellX = worldToGrid(aim.feetX);
  const cellZ = worldToGrid(aim.feetZ);
  const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const;

  for (const [dx, dz] of around) {
    for (const level of [feetLevel, feetLevel - 1, feetLevel + 1]) {
      const piece = lookup(cellX + dx, level, cellZ + dz);
      if (!piece) continue;
      const top =
        piece.type === 'wall'
          ? gridBase(piece.gridY) + (piece.baseY ?? 0) + GRID_HEIGHT
          : pieceSurfaceHeight(piece, aim.feetX, aim.feetZ);
      if (top !== null && Math.abs(top - aim.feetY) <= 0.45) return piece;
    }
  }

  // Kein Treffer ueber die Hoehe: die Zelle unter den Fuessen bleibt die Regel.
  return lookup(cellX, feetLevel, cellZ) ?? lookup(cellX, feetLevel - 1, cellZ);
}

/** Socket fuer die Rampe unter den Fuessen (Kette oder Bodenplatte). */
function walkSocket(
  graph: BuildSocketGraph,
  ramp: PlacedPiece,
  aim: BuildAim,
  pitchUp: number,
  chaining: boolean,
  wantsDown: boolean
): BuildSocket | null {
  const progress = rampWalkProgress(ramp, aim.feetX, aim.feetZ);
  const minProgress = RAMP_CHAIN_PROGRESS;
  const up = pitchUp >= -CHAIN_UP_RAD;
  const down = pitchUp < -CHAIN_DOWN_RAD;

  if (down && (chaining ? progress >= minProgress : true)) {
    // Platte: Blick nach unten heisst "an den Fuss" - Oberkante buendig.
    return graph.socketOf(ramp, 'ramp-bottom');
  }

  // Oben gilt der obere Socket **immer** - sonst entscheidet die Blickrundung
  // und setzt die Platte bis zu zwei Etagen zu hoch in die Luft.
  if (up && !wantsDown && (chaining ? progress >= minProgress && progress <= 0.5 : true)) {
    return graph.socketOf(ramp, 'ramp-top');
  }

  return null;
}

/** Dach-Socket, der die Zelle des Spielers (oder die davor) eindeckt. */
function roofSocket(
  graph: BuildSocketGraph,
  type: BuildPieceType,
  pitchUp: number,
  feetCell: { gridX: number; gridZ: number },
  feetLevel: number,
  step: { x: number; z: number }
): BuildSocket | null {
  if (type !== 'floor' || pitchUp < ROOF_RAD) return null;

  return (
    graph.roofSocketInto(feetCell.gridX, feetLevel + 1, feetCell.gridZ) ??
    graph.roofSocketInto(feetCell.gridX + step.x, feetLevel + 1, feetCell.gridZ + step.z)
  );
}

/**
 * Wo landet das gewaehlte Bauteil? (Zelle, Etage, Drehung, Standhoehe)
 */
export function solveBuildPlacement(input: BuildPlacementInput): BuildPlacement {
  const { type, aim } = input;
  const yaw = wrapAngle(aim.yaw);
  const pitchUp = clampValue(aim.pitchUp, -HALF_PI, HALF_PI);
  const reach = clampValue(input.aimDistance ?? BUILD_AIM_DISTANCE, 1, 12);

  const eyeY = aim.feetY + buildEyeHeight();
  const direction = buildLookDirection(yaw, pitchUp);
  const aimX = aim.feetX + direction.x * reach;
  const aimY = eyeY + direction.y * reach;
  const aimZ = aim.feetZ + direction.z * reach;

  const feetCell = { gridX: worldToGrid(aim.feetX), gridZ: worldToGrid(aim.feetZ) };
  const feetLevel = feetLevelOf(aim.feetY);

  // Eine Zelle in der Hauptblickrichtung - nie diagonal, nie zwei Zellen.
  const stroke = aim.strokeDirection;
  const step =
    stroke && (stroke.x !== 0 || stroke.z !== 0) ? stroke : dominantBuildDirection(yaw);
  const aheadX = feetCell.gridX + step.x;
  const aheadZ = feetCell.gridZ + step.z;

  const graph = new BuildSocketGraph(input.pieceAt ?? (() => null));
  const under = input.pieceAt ? standPieceUnder(input.pieceAt, aim, feetLevel) : null;

  // Kante und Standflaeche: das erste Teil an einer Festungs-/Baumhaus-/Fels-
  // kante sitzt buendig an der Kantenlinie, nicht auf der naechsten Etagenbasis.
  const edge = detectSurfaceEdge({
    feetX: aim.feetX,
    feetY: aim.feetY,
    feetZ: aim.feetZ,
    yaw,
    groundY: input.groundY
      ? (x, z) => (input.groundY as (gx: number, gz: number) => number)(worldToGrid(x), worldToGrid(z))
      : undefined,
    surfaceAt: input.surfaceAt,
  });
  const groundHere = input.groundY ? input.groundY(feetCell.gridX, feetCell.gridZ) : 0;
  const surfaceY = edge.found ? edge.surfaceY : Math.max(aim.feetY, groundHere);

  const canDescend = feetLevel - 1 >= 0;
  const grounded = aim.grounded === true;
  // Rampen sind der Abgang: ab 25 Grad Blick nach unten geht es **zwingend**
  // hinunter. Alle anderen Teile brauchen festen Stand (kein Bauen im Fall).
  const rampDownWish = pitchUp <= -RAMP_DESCEND_RAD && canDescend;
  const steepDown = pitchUp <= -RAMP_DOWN_RAD && canDescend && grounded;
  const fallback = type === 'ramp' ? rampDownWish : steepDown;
  const descending = canDescend && (aim.descend ?? fallback);

  const roofHit = roofSocket(graph, type, pitchUp, feetCell, feetLevel, step);
  const rampPlate =
    type === 'floor' && under?.type === 'ramp'
      ? walkSocket(graph, under, aim, pitchUp, false, false)
      : null;
  const chain =
    type === 'ramp' && under?.type === 'ramp'
      ? walkSocket(graph, under, aim, pitchUp, true, aim.descend ?? descending)
      : null;
  const edgeSocket =
    type === 'ramp' && under?.type === 'floor' && descending
      ? graph.edgeSocketTowards(under.gridX, under.gridY, under.gridZ, step)
      : null;
  const docking = roofHit ?? rampPlate ?? chain ?? edgeSocket;

  let gridX = aheadX;
  let gridY = feetLevel;
  let gridZ = aheadZ;
  let rotationY = type === 'ramp' ? rampUpRotation(yaw) : wallRotation(yaw);
  let baseY = roundMm(Math.max(0, surfaceY - gridBase(feetLevel)));
  let descend = false;
  let rampDown = false;
  let roof = false;
  let socketRole: BuildSocket['role'] | null = null;
  let anchorY: number | undefined;

  const target = docking ? socketTargetFor(docking, type) : null;

  if (docking && target && target.gridY >= 0) {
    socketRole = docking.role;
    gridX = target.gridX;
    gridY = target.gridY;
    gridZ = target.gridZ;
    rotationY = target.rotation;
    baseY = target.baseY;
    roof = docking.role === 'roof';
    descend = docking.role === 'ramp-bottom' || docking.role === 'edge';
    rampDown = type === 'ramp' && descend;
  } else if (type === 'floor') {
    // Bodenplatten folgen dem 3D-Blick (waagerecht 3,8 m * cos(pitch)); an der
    // Rasterlinie bleibt es bei der bisherigen Zelle (Hysterese).
    let cellX = worldToGrid(aimX);
    let cellZ = worldToGrid(aimZ);
    if (aim.snapFrom) {
      cellX = worldToGridHysteresis(aimX, aim.snapFrom.gridX);
      cellZ = worldToGridHysteresis(aimZ, aim.snapFrom.gridZ);
    }
    gridX = cellX;
    gridZ = cellZ;

    // Blick auf die eigenen Fuesse: Platte auf Standhoehe statt eine Etage tiefer.
    const ownCell = cellX === feetCell.gridX && cellZ === feetCell.gridZ;
    descend = descending && !ownCell;

    if (descend) {
      // Runterbauen: die Platte haengt eine Etage tiefer an der Kante.
      gridY = feetLevel - 1;
      baseY = under ? under.baseY ?? 0 : roundMm(Math.max(0, surfaceY - GRID_HEIGHT - gridBase(gridY)));
    } else {
      // Steht der Spieler auf einem Bauteil, liegt die Platte buendig auf dessen
      // Oberkante (Mauer, Wand, Plattform) - nicht auf der naechsten Etage, die
      // die Blickrundung sonst waehlt (Maueroberkanten liegen selten auf 4 m).
      if (under && under.type !== 'ramp') {
        gridY = under.gridY + (under.type === 'wall' ? 1 : 0);
        baseY = under.baseY ?? 0;
      } else {
        gridY = floorLevelForAim(pitchUp, aimY, aim.feetY);
        // Platte ueber dem oberen Rampenende: eine Etage hoeher (sonst Schraege).
        const rampLevel = input.rampLevelAt
          ? input.rampLevelAt(feetCell.gridX, feetCell.gridZ)
          : null;
        if (rampLevel !== null && aim.feetY >= (rampLevel + 1) * GRID_HEIGHT - RAMP_TOP_TOLERANCE) {
          gridY = Math.max(gridY, rampLevel + 1);
        }
        baseY = roundMm(Math.max(0, surfaceY - gridBase(gridY)));
      }
    }
    rotationY = 0;
  } else if (type === 'ramp') {
    if (descending) {
      // Abbruchkante: das Teil haengt eine Etage tiefer, hohe Kante zum
      // Spieler - die Oberkante endet exakt auf seiner Standhoehe.
      gridY = feetLevel - 1;
      rotationY = rampDownRotation(yaw);
      descend = true;
      rampDown = true;
      if (under) {
        baseY = under.baseY ?? 0;
      } else {
        anchorY = roundQuarter(surfaceY);
        baseY = roundMm(Math.max(0, anchorY - GRID_HEIGHT - gridBase(gridY)));
      }
    } else {
      gridY = feetLevel;
      rotationY = rampUpRotation(yaw);
      baseY = under ? under.baseY ?? 0 : roundMm(Math.max(0, surfaceY - gridBase(gridY)));
    }
  } else {
    // Wand: an der Kante vor dem Spieler, quer zum Blick
    if (descending && !under) {
      gridY = feetLevel - 1;
      descend = true;
      baseY = roundMm(Math.max(0, surfaceY - GRID_HEIGHT - gridBase(gridY)));
    } else {
      // Auf einer Mauer stehend gehoert die Wand auf deren Oberkante (eine Etage
      // hoeher), auf einer Platte auf dieselbe Etage.
      gridY = under ? under.gridY + (under.type === 'wall' ? 1 : 0) : feetLevel;
      baseY = under ? under.baseY ?? 0 : roundMm(Math.max(0, surfaceY - gridBase(gridY)));
    }
  }

  // Unter Etage 0 gibt es nichts zu bauen.
  if (gridY < 0) {
    gridY = 0;
    descend = false;
    rampDown = false;
    roof = false;
    anchorY = undefined;
    socketRole = null;
    baseY = roundMm(Math.max(0, surfaceY - gridBase(0)));
  }

  const bottom = gridBase(gridY) + baseY;
  const top =
    anchorY ?? bottom + (type === 'ramp' ? GRID_HEIGHT : getPieceConfig(type).height);

  return {
    type,
    gridX,
    gridY,
    gridZ,
    rotationY: normalizeRotation(rotationY),
    baseY,
    bottom,
    top,
    ...(anchorY !== undefined ? { anchorY } : {}),
    descend,
    rampDown,
    roof,
    socket: socketRole,
    foundation: foundationDepthFor(type, edge),
    edge: edge.found ? edge : null,
    insideArena: isGridInsideArena(gridX, gridY, gridZ),
    aimX,
    aimY,
    aimZ,
  };
}

