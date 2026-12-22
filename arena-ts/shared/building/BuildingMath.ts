/**
 * Geometrie des Bau-Systems - von Server und Client gleich benutzt.
 *
 * Server: Projektil-Treffer gegen Bauteile.
 * Client: darauf laufen, hochklettern, gegen Waende laufen.
 */

import {
  FLOOR_THICKNESS,
  GRID_SIZE,
  WALL_LENGTH,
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
 * Richtung der **hohen** Rampenkante aus ihrer Drehung.
 *
 * Konvention wie im Modell: 0 = hoch nach -Z, 90 = hoch nach -X, 180 = hoch
 * nach +Z, 270 = hoch nach +X. Dieselbe Richtung ist bei einer Wand die
 * **Kante**, auf der sie steht (siehe `wallEdgeOffset`).
 */
export function rampHighDirection(rotationY: number): { x: number; z: number } {
  switch (((Math.round(rotationY / 90) * 90) % 360 + 360) % 360) {
    case 0:
      return { x: 0, z: -1 };
    case 90:
      return { x: -1, z: 0 };
    case 180:
      return { x: 0, z: 1 };
    default:
      return { x: 1, z: 0 };
  }
}

/** Drehung, deren hohe Kante in diese Richtung zeigt (Umkehrung oben). */
export function rampHighRotation(direction: { x: number; z: number }): number {
  if (Math.abs(direction.x) >= Math.abs(direction.z)) return direction.x > 0 ? 270 : 90;
  return direction.z > 0 ? 180 : 0;
}

/**
 * Versatz einer Wand gegenueber der Zellmitte (Weltkoordinaten).
 *
 * Eine Wand steht **auf der Zellkante** - 2,00 m von der Zellmitte entfernt,
 * 0,28 m dick. Vier Waende in den vier Nachbarzellen bilden damit zusammen
 * mit Boden und Dach eine dichte 4 x 4 x 4 m-Box: Bodenplatte in Zelle C,
 * Waende auf den vier Kanten von C, Dach eine Etage darueber.
 */
export function wallEdgeOffset(rotationY: number): { x: number; z: number } {
  const high = rampHighDirection(rotationY);
  return { x: high.x * HALF, z: high.z * HALF };
}

/** Versatz des Bauteil-Mittelpunktes gegenueber der Zellmitte. */
export function piecePlacementOffset(
  type: BuildPieceType,
  rotationY: number
): { x: number; z: number } {
  if (type !== 'wall') return { x: 0, z: 0 };
  return wallEdgeOffset(rotationY);
}

/**
 * Halbe Kantenlaengen einer Wand in Weltachsen.
 *
 * Drehung 0/180: Wand laeuft in X (4,00 m) und ist in Z duenn (0,28 m).
 * Drehung 90/270: umgekehrt. Boden und Rampe fuellen immer das ganze Feld.
 */
export function wallHalfExtents(rotationY: number): { halfX: number; halfZ: number } {
  const thinInX = Math.abs(rampHighDirection(rotationY).x) === 1;
  return thinInX
    ? { halfX: WALL_THICKNESS / 2, halfZ: WALL_LENGTH / 2 }
    : { halfX: WALL_LENGTH / 2, halfZ: WALL_THICKNESS / 2 };
}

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
  // Wand auf der Zellkante: erst den Kantenversatz abziehen, dann drehen
  const offset = piecePlacementOffset(piece.type, piece.rotationY);
  const cx = gridCenter(piece.gridX) + offset.x;
  const cz = gridCenter(piece.gridZ) + offset.z;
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
  const offset = piecePlacementOffset(piece.type, piece.rotationY);
  const cx = gridCenter(piece.gridX) + offset.x;
  const cz = gridCenter(piece.gridZ) + offset.z;
  const base = gridBase(piece.gridY) + (piece.baseY ?? 0);

  // Grundflaeche: Wand haengt an ihrer Drehung, Boden/Rampe fuellen das Feld.
  const wall = wallHalfExtents(piece.rotationY);
  const extentX = piece.type === 'wall' ? wall.halfX : HALF;
  const extentZ = piece.type === 'wall' ? wall.halfZ : HALF;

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
  // Eine Wand ist 0,28 m duenn: wer an ihrer Kante steht, wird beim naechsten
  // Schritt 0,14 m zur Seite geschoben (`resolvePieceCollisions`). Sie klemmt
  // niemanden fest - und genau an der Kante will man bauen. Nur Boeden (Decke
  // ueber dem Kopf, Platte im Koerper) blockieren.
  if (piece.type === 'wall') return false;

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
    // `toLocal` dreht schon in das Bauteil-System: dort liegt die Laenge in X
    // (`depth`) und die Dicke in Z (`width`) - unabhaengig von der Drehung.
    const local = toLocal(piece, x + dx, z + dz);
    return Math.abs(local.x) <= config.depth / 2 && Math.abs(local.z) <= config.width / 2;
  };

  const mid = feetY + capsuleHeight * 0.5;
  // Achse entlang der Figur: Schritte von hoechstens 0,25 m, damit eine duenne
  // Decke (0,25 m) zwischen zwei Proben nicht durchrutscht.
  const samples: Array<readonly [number, number, number]> = [];
  const steps = Math.max(2, Math.ceil(capsuleHeight / 0.25));
  for (let index = 0; index <= steps; index += 1) {
    const y = feetY + 0.05 + (capsuleHeight - 0.1) * (index / steps);
    samples.push([0, y, 0]);
  }
  samples.push([radius, mid, 0], [-radius, mid, 0], [0, mid, radius], [0, mid, -radius]);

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
