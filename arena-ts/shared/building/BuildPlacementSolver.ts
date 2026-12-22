/**
 * Bau-Platzierung - die **eine** Wahrheit fuer Client und Server.
 *
 * `solveBuildPlacement()` beantwortet in einem Schritt: welche Zelle, welche
 * Etage, welche Drehung, welche Standhoehe - also exakt die Weltkoordinaten von
 * Unter- und Oberkante. Client (BuildController) und Server (BuildingSystem)
 * rufen dieselbe Funktion mit denselben Eingaben auf.
 *
 * Die Entscheidung faellt in dieser Reihenfolge:
 *
 * 1. **Socket** - Rampe oder Bodenplatte unter den Fuessen liefert ueber den
 *    Socket-Graph die naechste Zelle, Etage und Standhoehe; Blick nach oben
 *    (> 30 Grad) rastet die Bodenplatte als Dach am Wand-Socket ein.
 * 2. **Kante** - an einer Festungs-, Baumhaus- oder Felskante richtet
 *    `SurfaceEdgeDetector` das erste Teil an der Kantenlinie aus.
 * 3. **Raster** - sonst: Bodenplatte folgt dem 3D-Blick, Wand und Rampe landen
 *    eine Zelle voraus auf der eigenen Etage.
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
import { rampHighRotation, type PlacedPiece } from './BuildingMath';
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
  /** Standhoehe des Gelaendes im Zielfeld (Meter, 0 auf flachem Raster) */
  groundY?: (gridX: number, gridZ: number) => number;
  /** Statisches Bauwerk (Deck, Bruecke, Fels) in Weltkoordinaten */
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
  /** Standhoehe innerhalb der Etage (0 auf flachem Raster) */
  baseY: number;
  /** Unterkante und Oberkante in Weltkoordinaten */
  bottom: number;
  top: number;
  /** Verankerung an einer Kante (auf 0,25 m gerundet), wird als `baseY` vererbt */
  anchorY?: number;
  /** true = haengt eine Etage tiefer (Runterbauen an der Kante) */
  descend: boolean;
  /** true = Rampe fuehrt nach unten */
  rampDown: boolean;
  /** true = die Bodenplatte rastet als Dach ein */
  roof: boolean;
  /** Welcher Socket den Anschluss bestimmt hat (null = freies Raster) */
  socket: BuildSocket['role'] | null;
  /** Fundament-Tiefe nach unten (1,2 m auf freiem Hang, sonst 0) */
  foundation: number;
  /** Kante, an der das Teil ausgerichtet wurde (null = keine Kante) */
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

function roundQuarter(value: number): number {
  return Math.round(value * 4) / 4;
}

/** Bauteil direkt unter den Fuessen (eigene Zelle, eigene oder eine Etage tiefer). */
function pieceUnderFeet(
  pieceAt: PieceLookup | undefined,
  cellX: number,
  cellZ: number,
  feetLevel: number
): PlacedPiece | null {
  if (!pieceAt) return null;
  return pieceAt(cellX, feetLevel, cellZ) ?? pieceAt(cellX, feetLevel - 1, cellZ);
}

/**
 * Socket fuer die Rampe unter den Fuessen.
 *
 * Kette (Bauteil Rampe): aufwaerts ab 35 % von der hohen Kante weg und Blick
 * >= -15 Grad am `ramp-top`, abwaerts unter -20 Grad am `ramp-bottom`.
 * Bodenplatte: sie schliesst am Ende an, zu dem der Spieler schaut - oben auf
 * der Rampe oder unten davor, jeweils 35 % vom Ende weg.
 */
function walkSocket(
  graph: BuildSocketGraph,
  ramp: PlacedPiece,
  aim: BuildAim,
  pitchUp: number,
  /** true = Rampe (Kette), false = Bodenplatte (Abschluss) */
  chaining: boolean,
  wantsDown: boolean
): BuildSocket | null {
  const progress = rampWalkProgress(ramp, aim.feetX, aim.feetZ);
  const minProgress = RAMP_CHAIN_PROGRESS;
  const up = pitchUp >= -CHAIN_UP_RAD;
  const down = pitchUp < -CHAIN_DOWN_RAD;

  if (down && (chaining ? progress >= minProgress : true)) {
    // Platte (chaining = false): Blick nach unten heisst "an den Fuss" - immer
    // am unteren Socket, damit sie buendig mit der Rampenunterkante abschliesst.
    return graph.socketOf(ramp, 'ramp-bottom');
  }

  // Oben auf der Rampe gilt der obere Socket auch ohne die 35-% Strecke der
  // Kette: wer oben steht und eine Platte waehlt, will die Plattform - sonst
  // waere sie zwei Etagen zu hoch (Blick nach oben) oder mit Spalt.
  if (up && !wantsDown && (chaining ? progress >= minProgress && progress <= 0.5 : progress > 0)) {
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
  const under = pieceUnderFeet(input.pieceAt, feetCell.gridX, feetCell.gridZ, feetLevel);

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
    // Bodenplatten folgen dem 3D-Blick (waagerecht 3,8 m * cos(pitch)).
    let cellX = worldToGrid(aimX);
    let cellZ = worldToGrid(aimZ);
    if (aim.snapFrom) {
      // Raster-Hysterese: an der Linie bleibt es bei der bisherigen Zelle.
      cellX = worldToGridHysteresis(aimX, aim.snapFrom.gridX);
      cellZ = worldToGridHysteresis(aimZ, aim.snapFrom.gridZ);
    }
    gridX = cellX;
    gridZ = cellZ;

    // Blick auf die eigenen Fuesse: keine Etage tiefer, sondern eine Platte
    // auf Standhoehe - die verlaengert die Plattform bis zur Rasterlinie.
    const ownCell = cellX === feetCell.gridX && cellZ === feetCell.gridZ;
    descend = descending && !ownCell;

    if (descend) {
      // Runterbauen: die Platte haengt eine Etage tiefer an der Kante.
      gridY = feetLevel - 1;
      baseY = under ? under.baseY ?? 0 : roundMm(Math.max(0, surfaceY - GRID_HEIGHT - gridBase(gridY)));
    } else {
      gridY = floorLevelForAim(pitchUp, aimY, aim.feetY);
      // Bodenplatte ueber dem oberen Rampenende: eine Etage hoeher, sonst
      // wuerde sie in die Schraege ragen.
      const rampLevel = input.rampLevelAt
        ? input.rampLevelAt(feetCell.gridX, feetCell.gridZ)
        : null;
      if (rampLevel !== null && aim.feetY >= (rampLevel + 1) * GRID_HEIGHT - RAMP_TOP_TOLERANCE) {
        gridY = Math.max(gridY, rampLevel + 1);
      }
      baseY = under ? under.baseY ?? 0 : roundMm(Math.max(0, surfaceY - gridBase(gridY)));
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
      gridY = under ? under.gridY : feetLevel;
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

