/**
 * Geometrie des Bau-Systems - von Server und Client gleich benutzt.
 *
 * Server: Projektil-Treffer gegen Bauteile.
 * Client: darauf laufen, hochklettern, gegen Waende laufen.
 */

import {
  FLOOR_THICKNESS,
  GRID_SIZE,
  WALL_THICKNESS,
  BuildPieceType,
  gridBase,
  gridCenter,
  normalizeRotation,
  type BuildPieceConfig,
} from './BuildingConfig.ts';

/** Minimal benoetigte Angaben eines platzierten Bauteils. */
export interface PlacedPiece {
  readonly type: BuildPieceType;
  readonly gridX: number;
  readonly gridY: number;
  readonly gridZ: number;
  readonly rotationY: number;
  /**
   * Standhoehe des Gelaendes unter dem Feld (0 auf flachem Grund).
   *
   * In der offenen Welt steht fast jedes Bauteil auf einem Hang oder Plateau -
   * ohne diesen Wert wuerden Treffer- und Explosionspruefungen 12 m zu tief
   * rechnen.
   */
  readonly baseY?: number;
}

export interface PieceBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

const HALF = GRID_SIZE / 2;

/**
 * Maximale Stufe, die man im Laufen hochkommt.
 * Alles Hoehere wirkt wie eine Wand - sonst wuerde man an der hohen Kante einer
 * Rampe vier Einheiten nach oben springen.
 */
export const STEP_HEIGHT = 0.65;

/**
 * Ab dieser Abstufung bleibt der Spieler am Boden kleben (bergab).
 * Ohne das wuerde man eine Schraege hinunter in kleinen Spruengen huepfen.
 */
export const SNAP_DOWN_DISTANCE = 0.9;

/** Weltkoordinaten in das lokale System des Feldes drehen. */
function toLocal(piece: PlacedPiece, x: number, z: number): { x: number; z: number } {
  const cx = gridCenter(piece.gridX);
  const cz = gridCenter(piece.gridZ);
  const dx = x - cx;
  const dz = z - cz;

  const rotation = normalizeRotation(piece.rotationY);
  if (rotation === 0) return { x: dx, z: dz };

  // Umkehrung der Modell-Drehung (Modell: x' = x cos + z sin, z' = -x sin + z cos).
  // Das Vorzeichen ist entscheidend - sonst liegt die Laufflaeche bei 90/270 Grad
  // spiegelverkehrt zum sichtbaren Modell.
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  return {
    x: dx * cos - dz * sin,
    z: dx * sin + dz * cos,
  };
}

/** Liegt (x,z) ueber der Grundflaeche des Bauteils? */
export function isOverPiece(piece: PlacedPiece, x: number, z: number, padding = 0): boolean {
  const local = toLocal(piece, x, z);
  return Math.abs(local.x) <= HALF + padding && Math.abs(local.z) <= HALF + padding;
}

/**
 * Hoehe der begehbaren Oberflaeche an dieser Stelle.
 *
 * `padding` erweitert die Grundflaeche um diesen Betrag - damit steht man an der
 * Kante nicht in der Luft, wenn der Mittelpunkt schon knapp daneben liegt.
 * Ausserhalb wird die Hoehe auf den Rand geklemmt und NICHT fortgeschrieben.
 * Gibt null zurueck, wenn das Bauteil dort keine Flaeche bietet (Wand).
 */
export function pieceSurfaceHeight(
  piece: PlacedPiece,
  x: number,
  z: number,
  padding = 0
): number | null {
  if (piece.type === 'wall') return null;

  const local = toLocal(piece, x, z);
  if (Math.abs(local.x) > HALF + padding || Math.abs(local.z) > HALF + padding) return null;

  const base = gridBase(piece.gridY) + (piece.baseY ?? 0);

  if (piece.type === 'floor') return base + FLOOR_THICKNESS;

  // Rampe: steigt von der +Z-Kante (unten) zur -Z-Kante (oben)
  const clampedZ = Math.min(HALF, Math.max(-HALF, local.z));
  const t = (HALF - clampedZ) / GRID_SIZE;
  return base + t * GRID_SIZE;
}

/** Hoechste Bauwerk-Oberflaeche unter einer Position (0, wenn keine). */
export function piecesGroundHeight(
  pieces: readonly PlacedPiece[],
  x: number,
  z: number,
  padding = 0
): number {
  let height = 0;

  for (const piece of pieces) {
    const surface = pieceSurfaceHeight(piece, x, z, padding);
    if (surface !== null && surface > height) height = surface;
  }

  return height;
}

export interface SurfaceSample {
  /** Hoechste Flaeche, die von der Fuesse-Hoehe aus erreichbar ist (0 = Arena-Boden) */
  height: number;
  /** true, wenn eine Flaeche mehr als stepHeight ueber den Fuessen liegt */
  blocked: boolean;
}

/**
 * Begehbare Flaeche an einer Stelle, bewertet aus der Sicht der Fuesse.
 *
 * Flaechen, die zu hoch liegen (steile Rampenkante, Boden ueber einem), werden
 * nicht bestiegen, sondern blockieren die Bewegung. Das haelt das Laufen auf der
 * Schraege fluessig und verhindert das Hochteleportieren an der hohen Kante.
 */
export function sampleBuildingSurface(
  pieces: readonly PlacedPiece[],
  x: number,
  z: number,
  feetY: number,
  stepHeight: number = STEP_HEIGHT,
  padding = 0
): SurfaceSample {
  let height = 0;
  let blocked = false;

  for (const piece of pieces) {
    const surface = pieceSurfaceHeight(piece, x, z, padding);
    if (surface === null) continue;

    if (surface > feetY + stepHeight) {
      blocked = true;
      continue;
    }

    if (surface > height) height = surface;
  }

  return { height, blocked };
}

/** Achsenparallele Huelle eines Bauteils (auch fuer gedrehte Teile). */
export function pieceBounds(piece: PlacedPiece, config: BuildPieceConfig): PieceBounds {
  const cx = gridCenter(piece.gridX);
  const cz = gridCenter(piece.gridZ);
  const base = gridBase(piece.gridY) + (piece.baseY ?? 0);

  const rotation = normalizeRotation(piece.rotationY);
  const swapped = rotation === 90 || rotation === 270;

  // Grundflaeche je nach Drehung tauschen
  const halfX = (swapped ? config.depth : config.width) / 2;
  const halfZ = (swapped ? config.width : config.depth) / 2;

  // Rampen und Boeden fuellen das Feld in beiden Achsen
  const extentX = piece.type === 'wall' ? Math.max(halfX, WALL_THICKNESS) : HALF;
  const extentZ = piece.type === 'wall' ? Math.max(halfZ, WALL_THICKNESS) : HALF;

  const height = piece.type === 'ramp' ? GRID_SIZE : config.height;

  return {
    minX: cx - extentX,
    maxX: cx + extentX,
    minY: base,
    maxY: base + height,
    minZ: cz - extentZ,
    maxZ: cz + extentZ,
  };
}

/** Trifft ein Punkt (z. B. ein Projektil) dieses Bauteil? */
export function pointInsidePiece(
  piece: PlacedPiece,
  config: BuildPieceConfig,
  x: number,
  y: number,
  z: number
): boolean {
  const bounds = pieceBounds(piece, config);
  return (
    x >= bounds.minX &&
    x <= bounds.maxX &&
    y >= bounds.minY &&
    y <= bounds.maxY &&
    z >= bounds.minZ &&
    z <= bounds.maxZ
  );
}

/**
 * Steckt eine Figur in diesem Bauteil?
 *
 * Die Kapsel wird als schmale Saeule geprueft: Punkte entlang der Achse plus
 * je einer nach vorn, hinten, links und rechts in Brusthoehe. Das reicht, um
 * "Bodenplatte in den eigenen Kopf gebaut" zu erkennen - und braucht keine
 * Physik, damit Client und Server dieselbe Antwort bekommen.
 *
 * Rampen zaehlen bewusst nicht mit: ihre Huelle ist ein voller Quader, darunter
 * stehen aber oft Spieler, ohne im Bauteil zu stecken.
 *
 * Der Seitenradius ist kleiner als die Kapsel (0,25 statt 0,35): wer an einer
 * Wand klebt, beruehrt sie mit der Kapsel, steckt aber nicht in ihr - sonst
 * wuerde die Befreiung ihn auf die Wandoberkante setzen.
 */
export function capsuleInsidePiece(
  piece: PlacedPiece,
  config: BuildPieceConfig,
  x: number,
  feetY: number,
  z: number,
  /** Kapselhoehe ueber den Fuessen (stehend 1,8 m, liegend 1,0 m) */
  capsuleHeight = 1.8,
  /** Kapselradius fuer die Seitproben */
  radius = 0.25
): boolean {
  if (piece.type === 'ramp') return false;

  // Eigene, exakte Grundflaeche: `pieceBounds` weitet die duenne Wandachse
  // fuer Trefferpruefungen auf 0,3 m auf - hier wuerde das "an der Wand
  // stehen" schon als "in der Wand stecken" zaehlen.
  const base = gridBase(piece.gridY) + (piece.baseY ?? 0);
  const top = base + config.height;

  // Ein Trittbrett **unter** den Fuessen ist kein Einklemmen: eine Platte, die
  // buendig mit der Standflaeche abschliesst (Oberkante hoechstens eine Stufe
  // ueber den Fuessen), darf gebaut werden - die Figur wird darauf gesetzt.
  // Alles, was hoeher reicht (Decke ueber dem Kopf), bleibt gesperrt.
  if (top <= feetY + 0.45) return false;

  const inside = (dx: number, y: number, dz: number): boolean => {
    if (y < base || y > top) return false;
    const local = toLocal(piece, x + dx, z + dz);
    return Math.abs(local.x) <= config.width / 2 && Math.abs(local.z) <= config.depth / 2;
  };

  const mid = feetY + capsuleHeight * 0.5;
  const samples: ReadonlyArray<readonly [number, number, number]> = [
    [0, feetY + 0.12, 0],
    [0, mid, 0],
    [0, feetY + capsuleHeight - 0.05, 0],
    [radius, mid, 0],
    [-radius, mid, 0],
    [0, mid, radius],
    [0, mid, -radius],
  ];

  return samples.some(([dx, y, dz]) => inside(dx, y, dz));
}

/**
 * Schiebt eine Position aus Waenden heraus (Kreis gegen Rechteck).
 * Gibt zurueck, ob etwas korrigiert wurde.
 */
export function resolvePieceCollisions(
  position: { x: number; y: number; z: number },
  pieces: readonly PlacedPiece[],
  configs: (type: BuildPieceType) => BuildPieceConfig,
  radius: number
): boolean {
  let changed = false;

  for (const piece of pieces) {
    if (piece.type !== 'wall') continue;

    const bounds = pieceBounds(piece, configs(piece.type));

    // steht der Spieler auf oder ueber der Wand? Dann nicht schieben
    if (position.y >= bounds.maxY - 0.05) continue;

    const closestX = Math.min(bounds.maxX, Math.max(position.x, bounds.minX));
    const closestZ = Math.min(bounds.maxZ, Math.max(position.z, bounds.minZ));
    const dx = position.x - closestX;
    const dz = position.z - closestZ;
    const distanceSq = dx * dx + dz * dz;

    if (distanceSq >= radius * radius) continue;

    if (distanceSq > 1e-6) {
      const distance = Math.sqrt(distanceSq);
      const push = (radius - distance) / distance;
      position.x += dx * push;
      position.z += dz * push;
    } else {
      // Mittelpunkt in der Wand: entlang der duennsten Achse herausschieben
      const toLeft = Math.abs(position.x - bounds.minX);
      const toRight = Math.abs(position.x - bounds.maxX);
      const toBack = Math.abs(position.z - bounds.minZ);
      const toFront = Math.abs(position.z - bounds.maxZ);
      const smallest = Math.min(toLeft, toRight, toBack, toFront);

      if (smallest === toLeft) position.x = bounds.minX - radius;
      else if (smallest === toRight) position.x = bounds.maxX + radius;
      else if (smallest === toBack) position.z = bounds.minZ - radius;
      else position.z = bounds.maxZ + radius;
    }

    changed = true;
  }

  return changed;
}
