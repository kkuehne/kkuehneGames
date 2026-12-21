/**
 * Bau-Support - darf hier ueberhaupt gebaut werden?
 *
 * Ein Bauteil haengt nicht in der Luft: es braucht einen Stuetzpunkt. Vier
 * Quellen zaehlen (in dieser Reihenfolge):
 *
 * 1. **Boden** - Etage 0 steht immer auf dem Grund.
 * 2. **Gelaende** - auf Huegeln und Plateaus liegt das Feld im Terrain.
 * 3. **Statik** - Deck, Mauer oder Kiste aus der Karte (der Aufrufer fragt
 *    seine Physik, weil die Karte nicht im Bau-System liegt).
 * 4. **Bauteil** - direkt darunter, waagerecht daneben auf derselben Etage
 *    oder als Kante eine Etage tiefer (Wand traegt Dach, Rampe traegt Platte).
 *
 * Client (Vorschau rot/gruen) und Server (Ablehnung mit `kein-halt`) rufen
 * dieselbe Funktion auf - so kann die Vorschau nicht gruen sein, waehrend der
 * Server ablehnt.
 */

import {
  GRID_HEIGHT,
  GRID_SIZE,
  gridCenter,
  type BuildPieceType,
} from './BuildingConfig.ts';

/**
 * So viel Hoehe darf ein Feld ueber dem Gelaende liegen und trotzdem als
 * "steht auf dem Terrain" gelten (Meter). Ein 4-m-Feld auf einem 3,5-m-Huegel
 * steckt zur Haelfte im Hang und ist damit getragen.
 */
export const SUPPORT_TERRAIN_TOLERANCE = 0.9;

/**
 * Ueberlappungs-Toleranz der Stuetzpunkt-Suche (Meter).
 *
 * Die Arena-Decks, Bruecken und Felskanten der Karte liegen **nicht** exakt auf
 * dem 4-m-Raster. Mit dieser Toleranz sucht der Aufrufer rund um das Feld
 * (0,9 m nach unten und zu den Seiten), damit ein Bauteil trotzdem andockt.
 */
export const SUPPORT_OVERLAP_TOLERANCE = 0.9;

/** Woher kommt der Halt? */
export type SupportKind =
  | 'ground'
  | 'terrain'
  | 'structure'
  | 'below'
  | 'neighbour'
  | 'corner'
  /** Anschlusszelle direkt vor den Fuessen eines Spielers, der fest steht. */
  | 'stand';

/** Alles, was die Support-Pruefung ueber die Umgebung wissen muss. */
export interface BuildSupportQuery {
  /** Steht in dieser Zelle schon ein Bauteil? */
  hasPiece(gridX: number, gridY: number, gridZ: number): boolean;
  /** Typ des Bauteils in dieser Zelle (null = leer). */
  pieceTypeAt?(gridX: number, gridY: number, gridZ: number): BuildPieceType | null;
  /** Gelaende-/Standhoehe des Feldes (0 auf flachem Grund). */
  groundY?(gridX: number, gridZ: number): number;
  /** Statisches Bauwerk unter dem Feld (Deck, Mauer, Kiste)? */
  staticSupportAt?(gridX: number, gridY: number, gridZ: number, type: BuildPieceType): boolean;
  /**
   * Runterbauen: das Teil haengt an der Kante **ueber** ihm (Turm, Mauer).
   *
   * Dann traegt auch ein Bauteil eine Etage hoeher in der Nachbarzelle.
   */
  hanging?: boolean;
  /**
   * Wo steht der Spieler, der gerade baut?
   *
   * Steht er fest, ist die Anschlusszelle direkt vor seinen Fuessen immer
   * baubar (Standzelle) - auch wenn die Karte dort keine rastergenaue Kante
   * hat. Nur belegte Felder und echte Hindernisse blockieren dann.
   */
  playerStand?: {
    x: number;
    z: number;
    feetY: number;
    grounded: boolean;
  };
}

/**
 * Punkte fuer die statische Stuetzpunkt-Suche: Feldmitte plus ein Ring in
 * `GRID_SIZE / 2 + SUPPORT_OVERLAP_TOLERANCE` Abstand (2,9 m).
 *
 * Damit wird ein Deck auch dann gefunden, wenn seine Kante bis zu 0,9 m
 * ausserhalb des Feldes liegt - der einzelne Strahl durch die Feldmitte
 * haette daneben gezielt.
 */
export function supportProbePoints(
  gridX: number,
  gridZ: number
): ReadonlyArray<{ x: number; z: number }> {
  const cx = gridCenter(gridX);
  const cz = gridCenter(gridZ);
  const r = GRID_SIZE / 2 + SUPPORT_OVERLAP_TOLERANCE;

  return [
    { x: cx, z: cz },
    { x: cx - r, z: cz },
    { x: cx + r, z: cz },
    { x: cx, z: cz - r },
    { x: cx, z: cz + r },
    { x: cx - r, z: cz - r },
    { x: cx + r, z: cz - r },
    { x: cx - r, z: cz + r },
    { x: cx + r, z: cz + r },
  ];
}

/** Waagerechte Nachbarzellen (Norden ist -Z wie im restlichen Spiel). */
const NEIGHBOURS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Stuetzpunkt eines Feldes - `null`, wenn dort nichts haelt.
 *
 * Reine Funktion ohne Three.js, Rapier und Colyseus: Server, Client und die
 * Unit-Tests benutzen exakt dieselben Regeln.
 */
export function findSupport(
  type: BuildPieceType,
  gridX: number,
  gridY: number,
  gridZ: number,
  query: BuildSupportQuery
): SupportKind | null {
  // Etage 0 steht auf dem Grund - auf einem Huegel steckt sie im Hang
  if (gridY <= 0) return 'ground';

  const base = gridY * GRID_HEIGHT;
  const ground = query.groundY ? query.groundY(gridX, gridZ) : 0;
  if (base <= ground + SUPPORT_TERRAIN_TOLERANCE) return 'terrain';

  if (query.staticSupportAt && query.staticSupportAt(gridX, gridY, gridZ, type)) {
    return 'structure';
  }

  // Direkt darunter: Saeule aus Bauteilen
  if (query.hasPiece(gridX, gridY - 1, gridZ)) return 'below';

  for (const [dx, dz] of NEIGHBOURS) {
    const neighbourX = gridX + dx;
    const neighbourZ = gridZ + dz;

    // Gleiche Etage: Wand an Wand, Boden an Boden
    if (query.hasPiece(neighbourX, gridY, neighbourZ)) return 'neighbour';

    // Boeden und Rampen duerfen auf einer Kante aufsitzen: die Oberkante einer
    // Wand oder Rampe traegt die Kante der Platte (Dach auf vier Waenden,
    // Plattform ueber der Rampe). Eine Wand braucht dagegen eine Flaeche unter
    // sich oder eine Wand neben sich - eine Kante allein haelt sie nicht.
    if (type !== 'wall' && query.hasPiece(neighbourX, gridY - 1, neighbourZ)) {
      return 'corner';
    }

    // Runterbauen: das Teil haengt an der Kante **ueber** ihm. An einer Kante
    // steigt man von der Plattform auf das Teil und laeuft hinunter - vom
    // Turm, von der Mauer, von jeder Abbruchkante. Die Oberkante endet genau
    // an dieser Plattform, deshalb traegt sie.
    if (query.hanging) {
      if (query.hasPiece(neighbourX, gridY + 1, neighbourZ)) return 'corner';
      // Karten-Deck, Mauer oder Kiste als Kante: die Plattformen der Karte
      // stehen nicht im Bau-System, der Aufrufer fragt seine Physik.
      if (
        query.staticSupportAt &&
        query.staticSupportAt(neighbourX, gridY + 1, neighbourZ, type)
      ) {
        return 'corner';
      }
    }
  }

  // Standzelle: wer auf festem Grund steht, kann die Anschlusszelle vor seinen
  // Fuessen immer bebauen - auf Standhoehe oder eine Etage darunter. Die Karte
  // hat dort oft keine rastergenaue Kante (Decks, Bruecken, Felsaender), und
  // "ich stehe hier, ich will hier bauen" ist die verlaesslichste Auskunft, die
  // es gibt. Belegte Felder lehnt der Aufrufer vorher ab.
  const stand = query.playerStand;
  if (stand && stand.grounded) {
    const feetLevel = Math.floor(stand.feetY / GRID_HEIGHT);
    const cellX = Math.round(stand.x / GRID_SIZE);
    const cellZ = Math.round(stand.z / GRID_SIZE);
    const adjacent = Math.abs(gridX - cellX) <= 1 && Math.abs(gridZ - cellZ) <= 1;

    if (adjacent && (gridY === feetLevel || gridY === feetLevel - 1)) return 'stand';
  }

  return null;
}

/** Kurzform fuer Vorschau und Server: gibt es hier einen Stuetzpunkt? */
export function isSupportedPlacement(
  type: BuildPieceType,
  gridX: number,
  gridY: number,
  gridZ: number,
  query: BuildSupportQuery
): boolean {
  return findSupport(type, gridX, gridY, gridZ, query) !== null;
}

/** Deutsche Kurzbeschreibung fuer HUD und Logs. */
export function supportLabel(kind: SupportKind | null): string {
  switch (kind) {
    case 'ground':
      return 'Boden';
    case 'terrain':
      return 'Gelaende';
    case 'structure':
      return 'Bauwerk';
    case 'below':
      return 'Bauteil darunter';
    case 'neighbour':
      return 'Bauteil daneben';
    case 'corner':
      return 'Bauteilkante';
    case 'stand':
      return 'Standzelle';
    default:
      return 'kein Halt';
  }
}
