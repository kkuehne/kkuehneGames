/**
 * Bau-System: Raster, Bauteil-Typen und Einrasten.
 *
 * Ein Rasterfeld ist GRID_SIZE breit. Feld (gx, gy, gz) reicht von
 * gx*GRID_SIZE bis (gx+1)*GRID_SIZE (analog fuer y und z).
 */

export const GRID_SIZE = 4;

/**
 * Hoehe einer Etage. Senkrecht wird in derselben Rasterweite geschichtet:
 * Etage 0 = 0 bis 4, Etage 1 = 4 bis 8. Eigener Name, weil beim Bauen ueber
 * Rampen die Etage (nicht die waagerechte Zelle) gerundet wird.
 */
export const GRID_HEIGHT = GRID_SIZE;

export type BuildPieceType = 'wall' | 'floor' | 'ramp';

export interface BuildPieceConfig {
  readonly type: BuildPieceType;
  readonly name: string;
  readonly maxHp: number;
  /** Kantenlaengen in Weltenheiten */
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly color: number;
}

/** Wandstärke in Weltenheiten */
export const WALL_THICKNESS = 0.3;
/** Bodendicke in Weltenheiten */
export const FLOOR_THICKNESS = 0.3;

export const BUILD_PIECES: Readonly<Record<BuildPieceType, BuildPieceConfig>> = {
  wall: {
    type: 'wall',
    name: 'Wand',
    maxHp: 100,
    width: WALL_THICKNESS,
    height: GRID_SIZE,
    depth: GRID_SIZE,
    color: 0x93a4bd,
  },
  floor: {
    type: 'floor',
    name: 'Boden',
    maxHp: 80,
    width: GRID_SIZE,
    height: FLOOR_THICKNESS,
    depth: GRID_SIZE,
    color: 0x7f8ea8,
  },
  ramp: {
    type: 'ramp',
    name: 'Rampe',
    maxHp: 100,
    width: GRID_SIZE,
    height: GRID_SIZE,
    depth: GRID_SIZE,
    color: 0xa2b1c9,
  },
};

/** Reihenfolge fuer Tasten 1/2/3 im Baumodus */
export const BUILD_ORDER: readonly BuildPieceType[] = ['wall', 'floor', 'ramp'];

export const MAX_PIECES = 240;
export const GRID_LIMIT_XZ = 7;
export const GRID_LIMIT_Y = 7;

export interface GridPosition {
  gridX: number;
  gridY: number;
  gridZ: number;
}

export function isBuildPieceType(value: unknown): value is BuildPieceType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BUILD_PIECES, value);
}

export function getPieceConfig(type: BuildPieceType): BuildPieceConfig {
  return BUILD_PIECES[type];
}

/**
 * Waagerechte Weltkoordinate auf die naechste Rasterlinie einrasten.
 * Zellen liegen MITTIG auf den Vielfachen von GRID_SIZE - so steht ein Bauteil
 * genau dort, wohin der Spieler zielt.
 */
export function worldToGrid(value: number): number {
  return Math.round(value / GRID_SIZE);
}

/** Senkrecht wird in Stufen geschichtet: Feld 0 = 0 bis 4, Feld 1 = 4 bis 8 ... */
export function worldToGridHeight(value: number): number {
  return Math.floor(value / GRID_HEIGHT);
}

/** Mittelpunkt eines Feldes in einer waagerechten Achse. */
export function gridCenter(index: number): number {
  return index * GRID_SIZE;
}

/** Unterkante eines Feldes in der Hoehe. */
export function gridBase(index: number): number {
  return index * GRID_SIZE;
}

export function snapWorldToGrid(x: number, y: number, z: number): GridPosition {
  return {
    gridX: worldToGrid(x),
    gridY: worldToGridHeight(y),
    gridZ: worldToGrid(z),
  };
}

/** Eindeutiger Schluessel eines Rasters (ein Bauteil pro Feld). */
export function cellKey(gridX: number, gridY: number, gridZ: number): string {
  return `${gridX},${gridY},${gridZ}`;
}

export function normalizeRotation(rotationY: number): number {
  const rounded = Math.round(rotationY / 90) * 90;
  return ((rounded % 360) + 360) % 360;
}

export function isGridInsideArena(gridX: number, gridY: number, gridZ: number): boolean {
  return (
    Math.abs(gridX) <= GRID_LIMIT_XZ &&
    Math.abs(gridZ) <= GRID_LIMIT_XZ &&
    gridY >= 0 &&
    gridY <= GRID_LIMIT_Y
  );
}
