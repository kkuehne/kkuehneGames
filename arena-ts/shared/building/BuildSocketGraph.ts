/**
 * Bau-Sockets - das einheitliche Anschluss-System aller Bauteile.
 *
 * Jedes Bauteil besitzt **gerichtete Sockets**: eine Stelle in der Welt, eine
 * Schrittrichtung zur Partnerzelle, einen Etagenversatz und die Standhoehe
 * (`baseY`), die der Partner erbt. Damit gibt es genau eine Sprache fuer
 * Hochbauen, Runterbauen und Dach - Client und Server fragen dieselbe Graph-
 * Abfrage und koennen nicht auseinanderlaufen.
 *
 * Geometrie einer Zelle (4 x 4 x 4 m, Mitte auf `gridCenter`, Unterkante auf
 * `gridBase(gridY) + baseY`):
 *
 * | Bauteil | Groesse | Lage |
 * | --- | --- | --- |
 * | Boden/Dach | 4,00 x 0,25 x 4,00 | fuellt die Zelle, Unterkante auf `baseY` |
 * | Wand | 4,00 x 4,00 x 0,28 | auf einer Zellkante, 2,00 m von der Mitte |
 * | Rampe | 4,00 breit, 4,00 m Steigung | diagonal von `baseY` auf `baseY + 4` |
 *
 * Sockets je Bauteil:
 *
 * - **Wand** `roof`: oben auf `baseY + 4,0 m`, zeigt in die Zelle, die sie
 *   umschliesst (`+1` Etage). Blick nach oben + Bodenplatte = dichtes Dach.
 * - **Aufwaerts-Rampe** `ramp-top`: obere Kante (`baseY + 4,0 m`), eine Zelle
 *   in Steigrichtung, `+1` Etage.
 * - **Abwaerts-Rampe** `ramp-bottom`: untere Kante (`baseY`), eine Zelle in
 *   Fallrichtung, `-1` Etage.
 * - **Bodenplatte** `edge` (4x): jede Kante auf `baseY`, eine Zelle nach
 *   aussen, `-1` Etage - dort setzt die Abwaerts-Rampe mit ihrer Oberkante
 *   oder eine Bodenplatte buendig an.
 */

import {
  FLOOR_THICKNESS,
  GRID_HEIGHT,
  GRID_SIZE,
  gridBase,
  gridCenter,
  normalizeRotation,
  type BuildPieceType,
} from './BuildingConfig.ts';
import {
  rampHighDirection,
  rampHighRotation,
  wallEdgeOffset,
  type PlacedPiece,
} from './BuildingMath.ts';

/** Was haengt an diesem Socket? */
export type BuildSocketRole =
  /** Dach-Socket oben auf einer Wand */
  | 'roof'
  /** obere Kante einer Aufwaerts-Rampe */
  | 'ramp-top'
  /** untere Kante einer Abwaerts-Rampe */
  | 'ramp-bottom'
  /** Aussenkante einer Bodenplatte */
  | 'edge';

export interface BuildCell {
  readonly gridX: number;
  readonly gridY: number;
  readonly gridZ: number;
}

/**
 * Ein Anschluss-Socket in Weltkoordinaten.
 *
 * `step` ist die Zelle, in der der Partner landet (relativ zum Besitzer),
 * `levelDelta` seine Etage relativ zum Besitzer und `baseY` die Standhoehe,
 * die er erbt. `rotation` ist die Drehung, mit der der Partner buendig
 * abschliesst (`null` = der Partner darf sich frei ausrichten).
 */
export interface BuildSocket {
  readonly role: BuildSocketRole;
  readonly owner: BuildCell;
  readonly type: BuildPieceType;
  /** Weltanker des Sockets (Kante bzw. Dachflaeche) */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly step: { readonly x: number; readonly z: number };
  readonly levelDelta: number;
  readonly baseY: number;
  readonly rotation: number | null;
  readonly accepts: readonly BuildPieceType[];
}

const NEIGHBOURS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

const CELL_PIECES: readonly BuildPieceType[] = ['floor', 'ramp'];

function cellOf(piece: PlacedPiece): BuildCell {
  return { gridX: piece.gridX, gridY: piece.gridY, gridZ: piece.gridZ };
}

function socket(
  piece: PlacedPiece,
  role: BuildSocketRole,
  anchor: { x: number; y: number; z: number },
  step: { x: number; z: number },
  levelDelta: number,
  rotation: number | null,
  accepts: readonly BuildPieceType[]
): BuildSocket {
  return {
    role,
    owner: cellOf(piece),
    type: piece.type,
    x: anchor.x,
    y: anchor.y,
    z: anchor.z,
    step,
    levelDelta,
    baseY: piece.baseY ?? 0,
    rotation,
    accepts,
  };
}

/**
 * Sockets eines platzierten Bauteils in Weltkoordinaten.
 *
 * Reine Geometrie: keine Nachbarschaft, keine Entscheidung - nur "hier kann
 * etwas andocken". Der Solver waehlt daraus den passenden Anschluss.
 */
export function socketsOf(piece: PlacedPiece): BuildSocket[] {
  const rotation = normalizeRotation(piece.rotationY);
  const base = gridBase(piece.gridY) + (piece.baseY ?? 0);
  const cx = gridCenter(piece.gridX);
  const cz = gridCenter(piece.gridZ);

  if (piece.type === 'wall') {
    // Dach-Socket: Oberkante der Wand, Ziel ist die eingefasste Nachbarzelle
    const high = rampHighDirection(rotation);
    const edge = wallEdgeOffset(rotation);
    return [
      socket(
        piece,
        'roof',
        { x: cx + edge.x, y: base + GRID_HEIGHT, z: cz + edge.z },
        { x: high.x, z: high.z },
        +1,
        // Ein Dach ist eine Platte ohne Drehung
        0,
        ['floor']
      ),
    ];
  }

  if (piece.type === 'floor') {
    // Vier Aussenkanten: runterbauen an der Kante, Plattform verlaengern
    return NEIGHBOURS.map(([dx, dz]) =>
      socket(
        piece,
        'edge',
        { x: cx + dx * (GRID_SIZE / 2), y: base, z: cz + dz * (GRID_SIZE / 2) },
        { x: dx, z: dz },
        -1,
        null,
        CELL_PIECES
      )
    );
  }

  // Rampe: obere Kante (Steigrichtung) und untere Kante (Fallrichtung)
  const uphill = rampHighDirection(rotation);
  return [
    socket(
      piece,
      'ramp-top',
      { x: cx + uphill.x * (GRID_SIZE / 2), y: base + GRID_HEIGHT, z: cz + uphill.z * (GRID_SIZE / 2) },
      { x: uphill.x, z: uphill.z },
      +1,
      rotation,
      CELL_PIECES
    ),
    socket(
      piece,
      'ramp-bottom',
      { x: cx - uphill.x * (GRID_SIZE / 2), y: base, z: cz - uphill.z * (GRID_SIZE / 2) },
      { x: -uphill.x, z: -uphill.z },
      -1,
      rotation,
      CELL_PIECES
    ),
  ];
}

/** Etage und Standhoehe, auf der eine Rampe den Spieler traegt (Anteil 0..1). */
export interface RampWalk {
  readonly piece: PlacedPiece;
  /** 0 = obere Kante, 1 = untere Kante (in Steigrichtung gemessen) */
  readonly progress: number;
}

/**
 * Wie weit ist der Spieler auf dieser Rampe gelaufen?
 *
 * Gemessen wird waagerecht entlang der Rampenachse: 0 an der hohen Kante,
 * 1 an der niedrigen. Nur damit sind ">= 35 % gelaufen" und "noch oben"
 * dieselbe Zahl fuer Client, Server und Tests.
 */
export function rampWalkProgress(piece: PlacedPiece, feetX: number, feetZ: number): number {
  const high = rampHighDirection(piece.rotationY);
  const centerX = gridCenter(piece.gridX);
  const centerZ = gridCenter(piece.gridZ);
  const fromHigh =
    GRID_SIZE / 2 - ((feetX - centerX) * high.x + (feetZ - centerZ) * high.z);
  const clamped = Math.min(GRID_SIZE, Math.max(0, fromHigh));
  return clamped / GRID_SIZE;
}

/**
 * Der Socket-Graph einer Bauwelt.
 *
 * Der Aufrufer liefert nur "was steht in dieser Zelle" - Client (Schema),
 * Server (Bauteil-Map) und Tests (Map) benutzen dieselbe Klasse. Der Graph
 * haelt selbst keinen Zustand, er liest bei jeder Frage neu.
 */
export class BuildSocketGraph {
  public constructor(
    private readonly pieceAt: (gridX: number, gridY: number, gridZ: number) => PlacedPiece | null
  ) {}

  /** Bauteil in einer Zelle (null = leer). */
  public pieceInCell(gridX: number, gridY: number, gridZ: number): PlacedPiece | null {
    return this.pieceAt(gridX, gridY, gridZ);
  }

  /** Sockets eines Bauteils in einer Zelle. */
  public socketsInCell(gridX: number, gridY: number, gridZ: number): BuildSocket[] {
    const piece = this.pieceAt(gridX, gridY, gridZ);
    return piece ? socketsOf(piece) : [];
  }

  /** Socket einer Rolle an genau diesem Bauteil (null = gibt es nicht). */
  public socketOf(piece: PlacedPiece, role: BuildSocketRole): BuildSocket | null {
    return socketsOf(piece).find((entry) => entry.role === role) ?? null;
  }

  /** Kanten-Socket einer Bodenplatte in Richtung `step` (null = keine Platte). */
  public edgeSocketTowards(
    gridX: number,
    gridY: number,
    gridZ: number,
    step: { x: number; z: number }
  ): BuildSocket | null {
    const piece = this.pieceAt(gridX, gridY, gridZ);
    if (!piece || piece.type !== 'floor') return null;

    return (
      socketsOf(piece).find(
        (entry) => entry.role === 'edge' && entry.step.x === step.x && entry.step.z === step.z
      ) ?? null
    );
  }

  /**
   * Dach-Socket, der **diese** Zelle auf dieser Etage eindeckt.
   *
   * Gesucht wird eine Wand eine Etage tiefer, deren Dach-Socket hierher zeigt -
   * ringsum und in der eigenen Zelle. Damit rastet die Bodenplatte beim Blick
   * nach oben als dichtes Dach ein.
   */
  public roofSocketInto(gridX: number, gridY: number, gridZ: number): BuildSocket | null {
    const candidates: Array<readonly [number, number]> = [[0, 0], ...NEIGHBOURS];

    for (const [dx, dz] of candidates) {
      const piece = this.pieceAt(gridX + dx, gridY - 1, gridZ + dz);
      if (!piece || piece.type !== 'wall') continue;

      for (const entry of socketsOf(piece)) {
        if (entry.role !== 'roof') continue;
        if (entry.owner.gridX + entry.step.x !== gridX) continue;
        if (entry.owner.gridZ + entry.step.z !== gridZ) continue;
        if (entry.owner.gridY + entry.levelDelta !== gridY) continue;
        return entry;
      }
    }

    return null;
  }

  /** Steht in dieser Zelle eine Rampe auf dieser Etage? */
  public rampAt(gridX: number, gridY: number, gridZ: number): PlacedPiece | null {
    const piece = this.pieceAt(gridX, gridY, gridZ);
    return piece && piece.type === 'ramp' ? piece : null;
  }

  /**
   * Rampe unter den Fuessen - eigene Etage oder eine darunter.
   *
   * Die Standzelle sucht zuerst die eigene Etage: wer oben auf einer Rampe
   * steht, steht in der Etage ihrer Oberkante.
   */
  public rampUnder(feetCellX: number, feetLevel: number, feetCellZ: number): PlacedPiece | null {
    return (
      this.rampAt(feetCellX, feetLevel, feetCellZ) ??
      this.rampAt(feetCellX, feetLevel - 1, feetCellZ)
    );
  }
}

/** Zielzelle, die ein Socket fuer ein bestimmtes Bauteil vorgibt. */
export interface SocketTarget {
  gridX: number;
  gridY: number;
  gridZ: number;
  baseY: number;
  rotation: number;
}

/**
 * Zielzelle eines Sockets fuer ein bestimmtes Bauteil.
 *
 * Der Socket sagt, **wo** der Anschluss liegt; welches Bauteil dort andockt,
 * entscheidet ueber Etage und Standhoehe:
 *
 * - Rampe an `ramp-top`/`ramp-bottom`: eine Etage hoeher bzw. tiefer, gleiche
 *   Drehung - die Kette schliesst Kante an Kante.
 * - Bodenplatte an `ramp-top`/`roof`: auf die naechste Etage (Unterkante auf
 *   der Rampen- bzw. Wandoberkante).
 * - Bodenplatte an `ramp-bottom`: gleiche Etage, eine Plattendicke tiefer -
 *   ihre Oberkante ist dann buendig mit der Rampenunterkante.
 * - Rampe an `edge`: eine Etage tiefer, hohe Kante zum Spieler.
 */
export function socketTargetFor(socket: BuildSocket, type: BuildPieceType): SocketTarget | null {
  const gridX = socket.owner.gridX + socket.step.x;
  const gridZ = socket.owner.gridZ + socket.step.z;

  if (socket.role === 'roof') {
    if (type !== 'floor') return null;
    return { gridX, gridY: socket.owner.gridY + 1, gridZ, baseY: socket.baseY, rotation: 0 };
  }

  if (socket.role === 'ramp-top') {
    return {
      gridX,
      gridY: socket.owner.gridY + 1,
      gridZ,
      baseY: socket.baseY,
      rotation: type === 'floor' ? 0 : socket.rotation ?? 0,
    };
  }

  if (socket.role === 'ramp-bottom') {
    if (type === 'floor') {
      // Platte am Rampenfuss: Oberkante auf der Rampenunterkante. Liegt die
      // Rampe auf Etage 0, ragt sie dafuer eine Plattendicke in die Etage
      // darunter - gibt es die nicht, bleibt nur buendig auf der Basis.
      const bottom = socket.baseY - FLOOR_THICKNESS;
      if (bottom >= 0) {
        return { gridX, gridY: socket.owner.gridY, gridZ, baseY: bottom, rotation: 0 };
      }
      if (socket.owner.gridY - 1 >= 0) {
        return {
          gridX,
          gridY: socket.owner.gridY - 1,
          gridZ,
          baseY: socket.baseY + GRID_HEIGHT - FLOOR_THICKNESS,
          rotation: 0,
        };
      }
      return { gridX, gridY: socket.owner.gridY, gridZ, baseY: 0, rotation: 0 };
    }
    return {
      gridX,
      gridY: socket.owner.gridY - 1,
      gridZ,
      baseY: socket.baseY,
      rotation: socket.rotation ?? 0,
    };
  }

  // Plattform-Kante: runterbauen
  if (type === 'floor') {
    return { gridX, gridY: socket.owner.gridY - 1, gridZ, baseY: socket.baseY, rotation: 0 };
  }
  return {
    gridX,
    gridY: socket.owner.gridY - 1,
    gridZ,
    baseY: socket.baseY,
    rotation: rampHighRotation({ x: -socket.step.x, z: -socket.step.z }),
  };
}
