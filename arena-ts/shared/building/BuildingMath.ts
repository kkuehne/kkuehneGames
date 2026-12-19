/**
 * Geometrie des Bau-Systems - von Server und Client gleich benutzt.
 *
 * Server: Projektil-Treffer gegen Bauteile.
 * Client: darauf laufen, hochklettern, gegen Waende laufen.
 */

import {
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

/** Weltkoordinaten in das lokale System des Feldes drehen. */
function toLocal(piece: PlacedPiece, x: number, z: number): { x: number; z: number } {
  const cx = gridCenter(piece.gridX);
  const cz = gridCenter(piece.gridZ);
  const dx = x - cx;
  const dz = z - cz;

  const rotation = normalizeRotation(piece.rotationY);
  if (rotation === 0) return { x: dx, z: dz };

  const rad = (-rotation * Math.PI) / 180;
  return {
    x: dx * Math.cos(rad) - dz * Math.sin(rad),
    z: dx * Math.sin(rad) + dz * Math.cos(rad),
  };
}

/** Liegt (x,z) ueber der Grundflaeche des Bauteils? */
export function isOverPiece(piece: PlacedPiece, x: number, z: number, padding = 0): boolean {
  const local = toLocal(piece, x, z);
  return Math.abs(local.x) <= HALF + padding && Math.abs(local.z) <= HALF + padding;
}

/**
 * Hoehe der begehbaren Oberflaeche an dieser Stelle.
 * Gibt null zurueck, wenn das Bauteil dort keine Flaeche bietet (Wand).
 */
export function pieceSurfaceHeight(piece: PlacedPiece, x: number, z: number): number | null {
  if (piece.type === 'wall') return null;
  if (!isOverPiece(piece, x, z)) return null;

  const base = gridBase(piece.gridY);

  if (piece.type === 'floor') return base + 0.3;

  // Rampe: steigt von der +Z-Kante (unten) zur -Z-Kante (oben)
  const local = toLocal(piece, x, z);
  const t = Math.min(1, Math.max(0, (HALF - local.z) / GRID_SIZE));
  return base + t * GRID_SIZE;
}

/** Hoechste Bauwerk-Oberflaeche unter einer Position (0, wenn keine). */
export function piecesGroundHeight(pieces: readonly PlacedPiece[], x: number, z: number): number {
  let height = 0;

  for (const piece of pieces) {
    const surface = pieceSurfaceHeight(piece, x, z);
    if (surface !== null && surface > height) height = surface;
  }

  return height;
}

/** Achsenparallele Huelle eines Bauteils (auch fuer gedrehte Teile). */
export function pieceBounds(piece: PlacedPiece, config: BuildPieceConfig): PieceBounds {
  const cx = gridCenter(piece.gridX);
  const cz = gridCenter(piece.gridZ);
  const base = gridBase(piece.gridY);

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
