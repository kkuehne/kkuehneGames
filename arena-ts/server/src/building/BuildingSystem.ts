import {
  GRID_SIZE,
  MAX_PIECES,
  buildBaseOffset,
  cellKey,
  getPieceConfig,
  groundLevelBase,
  isBuildPieceType,
  isGridInsideArena,
  normalizeRotation,
  type BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import { snapBuildTarget, normalizeBuildAim, type BuildAim } from '@arena/shared/building/BuildSnapping';
import { computeBuildPlacement } from '@arena/shared/building/BuildPlacement';
import {
  SUPPORT_OVERLAP_TOLERANCE,
  isSupportedPlacement,
} from '@arena/shared/building/BuildSupport';
import {
  capsuleInsidePiece,
  pieceBounds,
  pointInsidePiece,
} from '@arena/shared/building/BuildingMath';
import { pieceGroundHeight, type TerrainGenerator } from '@arena/shared/terrain/TerrainGenerator';

import { BuildingPiece } from './BuildingPiece.ts';

export interface BuildRequest {
  type: BuildPieceType;
  gridX: number;
  gridY: number;
  gridZ: number;
  rotationY?: number;
  /**
   * Blickdaten des Spielers. Sind sie da, rechnet der Server das Feld mit
   * derselben Funktion wie der Client (shared/building/BuildSnapping) neu und
   * ignoriert die mitgeschickten Rasterkoordinaten.
   */
  aim?: BuildAim;
  /** true = Auftrag kommt aus dem Turbo-Bau (gehaltene rechte Maustaste, 85 ms) */
  turbo?: boolean;
}

export type BuildRejection =
  | 'unbekannter-typ'
  | 'ausserhalb'
  | 'belegt'
  | 'limit'
  | 'ungueltig'
  | 'kein-halt'
  /** Eine Figur steht in dem Feld - Bauen wuerde sie einklemmen. */
  | 'kein-platz'
  /** Das Match steht auf `ended` (Siegerpodest) - es wird nicht gebaut. */
  | 'runde-beendet';

export interface BuildResult {
  ok: boolean;
  piece?: BuildingPiece;
  reason?: BuildRejection;
}

export interface BuildOptions {
  /**
   * Haltbarkeit aus dem Rucksack des Besitzers (Bau-Rucksack/Baupaket).
   * Ohne Angabe gilt die normale Wand.
   */
  maxHpMultiplier?: number;
  /**
   * Reichweite des Zielpunkts (Bau-Rucksack: 3.8 + 2 m). Server und Vorschau
   * muessen dieselbe Zahl benutzen, sonst baut man neben die Vorschau.
   */
  aimDistance?: number;
  /**
   * Nur an gueltigen Stuetzpunkten bauen (Boden, Gelaende, statisches Bauwerk
   * oder angrenzendes Bauteil). Das Spiel setzt das immer; die reine
   * Rasterpruefung der Unit-Tests laesst es weg.
   */
  requireSupport?: boolean;
  /** Statisches Bauwerk unter dem Feld (kommt vom Raum aus seiner Physik) */
  staticSupport?: (gridX: number, gridY: number, gridZ: number, type: BuildPieceType) => boolean;
  /**
   * Figuren, in denen nicht gebaut werden darf (Kapsel je Spieler).
   *
   * Der Raum fuellt das mit allen lebenden Spielern - so kann sich niemand
   * eine Bodenplatte in den Koerper oder direkt ueber den Kopf bauen.
   */
  bodies?: ReadonlyArray<{ x: number; feetY: number; z: number; height: number }>;
  /**
   * Standort des Bauenden (fuer die Standzelle).
   *
   * Steht er fest, ist die Anschlusszelle vor seinen Fuessen immer baubar -
   * auch wenn die Karte dort keine rastergenaue Kante hat.
   */
  playerStand?: { x: number; z: number; feetY: number; grounded: boolean };
}

export interface DamageResult {
  damaged: boolean;
  destroyed: boolean;
  piece?: BuildingPiece;
}

/**
 * BuildingSystem - verwaltet alle Bauteile eines Raums.
 *
 * Ein Feld darf genau ein Bauteil tragen. Der Schluessel dafuer ist die
 * Rasterzelle; damit ist die Pruefung "ist frei?" ein Map-Lookup.
 */
export class BuildingSystem {
  private readonly pieces = new Map<string, BuildingPiece>();
  private readonly occupancy = new Map<string, string>();
  private nextId = 1;
  /**
   * Gelaende der aktuellen Runde. Ist es gesetzt, setzt jedes neue Bauteil auf
   * der Hoehe seines Rasterfeldes auf (`getHeightAt`) statt auf y = 0.
   */
  private terrain: TerrainGenerator | null = null;

  /** Neue Landschaft (Rundenwechsel) bekannt machen. */
  public setTerrain(terrain: TerrainGenerator | null): void {
    this.terrain = terrain;
  }

  /** Standhoehe des Gelaendes unter einem Rasterfeld (Rampen an der Fusskante). */
  public groundYAt(gridX: number, gridZ: number, type: BuildPieceType = 'wall', rotationY = 0): number {
    return this.terrain ? pieceGroundHeight(this.terrain, type, gridX, gridZ, rotationY) : 0;
  }

  /**
   * Standhoehe eines Feldes **relativ zu seiner Etage** (`baseY`).
   *
   * Die Etage selbst steckt schon in `gridY` - hier bleibt nur der Anteil
   * innerhalb der Etage, sonst wuerde die Gelaendehoehe doppelt zaehlen und
   * jedes Teil eine Etage zu hoch stehen. `feetY` ist die Ebene, auf der der
   * Spieler steht (Plateau-Deck, eigene Wand); ohne Angabe gilt das Gelaende.
   */
  public baseOffsetAt(
    gridX: number,
    gridZ: number,
    gridY: number,
    type: BuildPieceType = 'wall',
    rotationY = 0,
    feetY?: number
  ): number {
    const groundY = this.groundYAt(gridX, gridZ, type, rotationY);
    return buildBaseOffset(gridY, groundY, typeof feetY === 'number' ? feetY : groundY);
  }

  public get count(): number {
    return this.pieces.size;
  }

  public get all(): BuildingPiece[] {
    return [...this.pieces.values()];
  }

  public getById(id: string): BuildingPiece | undefined {
    return this.pieces.get(id);
  }

  public isFree(gridX: number, gridY: number, gridZ: number): boolean {
    return !this.occupancy.has(cellKey(gridX, gridY, gridZ));
  }

  /** Typ des Bauteils in einer Zelle (null = leer). */
  public pieceTypeAt(gridX: number, gridY: number, gridZ: number): BuildPieceType | null {
    const id = this.occupancy.get(cellKey(gridX, gridY, gridZ));
    if (!id) return null;
    return this.pieces.get(id)?.type ?? null;
  }

  /**
   * Etage einer Rampe in dieser Saeule - Basis fuer das Einrasten von
   * Bodenplatten am oberen Rampenende.
   */
  public rampLevelAt(gridX: number, gridZ: number): number | null {
    let best: number | null = null;

    for (const piece of this.pieces.values()) {
      if (piece.type !== 'ramp') continue;
      if (piece.gridX !== gridX || piece.gridZ !== gridZ) continue;
      if (best === null || piece.gridY > best) best = piece.gridY;
    }

    return best;
  }

  /** Bauteil in genau dieser Zelle (null = leer). */
  public pieceAtCell(gridX: number, gridY: number, gridZ: number): BuildingPiece | null {
    const id = this.occupancy.get(cellKey(gridX, gridY, gridZ));
    return id ? this.pieces.get(id) ?? null : null;
  }

  /**
   * Rampe in dieser Saeule mit Drehung und Standhoehe.
   *
   * Fuer die Rampen-Kette: die naechste Rampe setzt buendig an ihrer Ober-
   * bzw. Unterkante an (dieselbe Abfrage macht der Client).
   */
  public rampAt(
    gridX: number,
    gridZ: number
  ): { level: number; rotationY: number; baseY: number } | null {
    let found: { level: number; rotationY: number; baseY: number } | null = null;

    for (const piece of this.pieces.values()) {
      if (piece.type !== 'ramp' || piece.gridX !== gridX || piece.gridZ !== gridZ) continue;
      if (found === null || piece.gridY > found.level) {
        found = { level: piece.gridY, rotationY: piece.rotationY, baseY: piece.baseY };
      }
    }

    return found;
  }

  /** Baut ein Bauteil, wenn Raster frei und innerhalb der Arena. */
  public place(ownerId: string, request: BuildRequest, options: BuildOptions = {}): BuildResult {
    if (!request || !isBuildPieceType(request.type)) return { ok: false, reason: 'unbekannter-typ' };
    if (this.pieces.size >= MAX_PIECES) return { ok: false, reason: 'limit' };

    let gridX = Math.round(Number(request.gridX));
    let gridY = Math.round(Number(request.gridY));
    let gridZ = Math.round(Number(request.gridZ));

    if (!Number.isFinite(gridX) || !Number.isFinite(gridY) || !Number.isFinite(gridZ)) {
      return { ok: false, reason: 'ungueltig' };
    }

    // Mit Blickdaten rechnet der Server das Ziel selbst - exakt wie die Vorschau
    // des Clients. Ohne (brauchbare) Blickdaten - Bots, alte Clients, Unsinn in
    // der Nachricht - gilt das Feld aus der Nachricht.
    const aim = normalizeBuildAim(request.aim);
    // Die Rampe bei steilem Blick nach unten bestimmt ihre Drehung selbst.
    let suggestedRotation: number | null = null;
    // Runterbauen: das Teil haengt eine Etage tiefer an der Kante.
    let descend = false;
    // Standhoehe aus der Platzierung (sonst aus Gelaende/Spielerebene)
    let placementBaseY: number | undefined;
    if (aim) {
      // Dieselbe Funktion wie die Vorschau des Clients - eine Wahrheit.
      const placement = computeBuildPlacement({
        type: request.type,
        aim,
        pieceAt: (x, y, z) => {
          const piece = this.pieceAtCell(x, y, z);
          return piece
            ? {
                type: piece.type,
                gridY: piece.gridY,
                rotationY: piece.rotationY,
                baseY: piece.baseY,
              }
            : null;
        },
        groundY: (x, z) =>
          this.terrain ? pieceGroundHeight(this.terrain, request.type, x, z, 0) : 0,
      });
      gridX = placement.gridX;
      gridY = placement.gridY;
      gridZ = placement.gridZ;
      suggestedRotation = placement.rotationY;
      descend = placement.descend;
      placementBaseY = placement.baseY;
    }

    if (!isGridInsideArena(gridX, gridY, gridZ)) return { ok: false, reason: 'ausserhalb' };
    if (!this.isFree(gridX, gridY, gridZ)) return { ok: false, reason: 'belegt' };

    const rotationY = normalizeRotation(Number(suggestedRotation ?? request.rotationY ?? 0));

    // Auf Huegeln und in Senken steht das Bauteil auf dem Boden des Feldes,
    // nicht auf dem Nullniveau - sonst schwebt eine Wand ueber dem Hang.
    // Gebaut wird auf dem hoeheren von Gelaende und Spielerebene: damit sitzt
    // ein Teil auf einem Plateau-Deck satt auf. Die abwaerts gerichtete Rampe
    // nimmt eine Etage tiefer an und haengt mit der hohen Kante an der Ebene
    // des Spielers (runterbauen vom Turm oder von der Mauer).
    const feetY = aim ? (descend ? aim.feetY - GRID_SIZE : aim.feetY) : undefined;
    const baseY =
      placementBaseY ?? this.baseOffsetAt(gridX, gridZ, gridY, request.type, rotationY, feetY);

    // Niemand baut sich (oder einen Mitspieler) in die eigene Kapsel ein: eine
    // Platte ueber dem Kopf oder im Koerper klemmt die Figur fest. Die Probe
    // kommt **vor** der Stuetzpunkt-Pruefung, damit die Meldung stimmt.
    if (options.bodies && options.bodies.length > 0) {
      const config = getPieceConfig(request.type);
      const candidate = { type: request.type, gridX, gridY, gridZ, rotationY, baseY };
      const blocked = options.bodies.some((body) =>
        capsuleInsidePiece(candidate, config, body.x, body.feetY, body.z, body.height)
      );
      if (blocked) return { ok: false, reason: 'kein-platz' };
    }

    // Verbindungs-Pruefung: nur an einem Stuetzpunkt bauen. Dieselbe Funktion
    // entscheidet im Client ueber gruen/rot - die Vorschau kann also nicht
    // luegen.
    if (options.requireSupport) {
      const supported = isSupportedPlacement(request.type, gridX, gridY, gridZ, {
        hasPiece: (x, y, z) => !this.isFree(x, y, z),
        pieceTypeAt: (x, y, z) => this.pieceTypeAt(x, y, z),
        // Verglichen wird mit der Etagenbasis, nicht mit der absoluten Hoehe:
        // `findSupport` rechnet mit `gridY * GRID_HEIGHT`.
        groundY: (x, z) => groundLevelBase(this.groundYAt(x, z, request.type, rotationY)),
        staticSupportAt: options.staticSupport,
        hanging: descend,
        playerStand: options.playerStand,
      });

      if (!supported) return { ok: false, reason: 'kein-halt' };
    }

    const piece = new BuildingPiece({
      id: `p${this.nextId++}`,
      type: request.type,
      gridX,
      gridY,
      gridZ,
      rotationY,
      ownerId,
      baseY,
      maxHpMultiplier: options.maxHpMultiplier,
    });

    this.pieces.set(piece.id, piece);
    this.occupancy.set(cellKey(gridX, gridY, gridZ), piece.id);

    return { ok: true, piece };
  }

  /** Schaden an dem Bauteil, das diesen Punkt enthaelt. */
  public damageAtPoint(x: number, y: number, z: number, amount: number): DamageResult {
    for (const piece of this.pieces.values()) {
      if (!pointInsidePiece(piece, getPieceConfig(piece.type), x, y, z)) continue;

      const destroyed = piece.damage(amount);
      if (destroyed) this.remove(piece.id);

      return { damaged: true, destroyed, piece };
    }

    return { damaged: false, destroyed: false };
  }

  /** Schaden an einem bestimmten Bauteil (z. B. aus einem Projektil-Raycast). */
  public damageById(id: string, amount: number): DamageResult {
    const piece = this.pieces.get(id);
    if (!piece) return { damaged: false, destroyed: false };

    const destroyed = piece.damage(amount);
    if (destroyed) this.remove(piece.id);

    return { damaged: true, destroyed, piece };
  }

  public remove(id: string): BuildingPiece | undefined {
    const piece = this.pieces.get(id);
    if (!piece) return undefined;

    this.pieces.delete(id);
    this.occupancy.delete(cellKey(piece.gridX, piece.gridY, piece.gridZ));
    return piece;
  }

  /**
   * Traegt die Struktur nach einem Verlust noch?
   *
   * Klassische Breitensuche ab allen bodennahen Bauteilen (`gridY === 0`):
   * Was ueber Kanten, Waende, Boeden und Rampen nicht mit dem Boden verbunden
   * ist, stuerzt ein. Das ist der Fortnite-Effekt - schiesst man die Stuetze
   * weg, faellt der Rest sofort.
   *
   * Die Methode entfernt die betroffenen Teile selbst und gibt sie zurueck,
   * damit der Raum Schema, NavGrid und Rapier-Collider nachziehen kann.
   */
  public collapseUnsupported(
    options: {
      /**
       * Steht das Teil auf einem Karten-Bauwerk (Deck, Bruecke, Felskante)?
       *
       * Solche Teile sind ebenfalls tragfaehig, auch wenn sie nicht bis Etage 0
       * reichen - der Raum beantwortet das mit seiner Physik.
       */
      staticSupportAt?: (piece: BuildingPiece) => boolean;
    } = {}
  ): BuildingPiece[] {
    const all = [...this.pieces.values()];
    if (all.length === 0) return [];

    const supported = new Set<string>();
    const queue: BuildingPiece[] = [];

    for (const piece of all) {
      const onGround = piece.gridY === 0;
      const onStatic = onGround || options.staticSupportAt?.(piece) === true;
      if (!onStatic) continue;
      supported.add(piece.id);
      queue.push(piece);
    }

    let head = 0;
    while (head < queue.length) {
      const current = queue[head++]!;

      for (const other of all) {
        if (supported.has(other.id)) continue;
        if (!this.touches(current, other)) continue;
        supported.add(other.id);
        queue.push(other);
      }
    }

    const collapsed = all.filter((piece) => !supported.has(piece.id));
    if (collapsed.length === 0) return [];

    for (const piece of collapsed) this.remove(piece.id);
    return collapsed;
  }

  /**
   * Zwei Bauteile beruehren sich so, dass sie sich gegenseitig tragen.
   *
   * Geprueft werden die **echten Huellen** der beiden Teile, um
   * `SUPPORT_OVERLAP_TOLERANCE` (0,9 m) nach unten und zu den Seiten
   * aufgeweitet. Damit halten auch Nachbarn zusammen, die nur an einer Kante
   * oder Ecke ueberlappen - die Karte baut schliesslich nicht auf dem Raster.
   */
  private touches(a: BuildingPiece, b: BuildingPiece): boolean {
    const boundsA = pieceBounds(a, getPieceConfig(a.type));
    const boundsB = pieceBounds(b, getPieceConfig(b.type));
    const tolerance = SUPPORT_OVERLAP_TOLERANCE;

    return (
      boundsA.minX - tolerance <= boundsB.maxX &&
      boundsA.maxX + tolerance >= boundsB.minX &&
      boundsA.minY - tolerance <= boundsB.maxY &&
      boundsA.maxY + tolerance >= boundsB.minY &&
      boundsA.minZ - tolerance <= boundsB.maxZ &&
      boundsA.maxZ + tolerance >= boundsB.minZ
    );
  }

  public clear(): void {
    this.pieces.clear();
    this.occupancy.clear();
    // `nextId` bleibt stehen: Bauteil-IDs bleiben ueber Runden hinweg eindeutig.
    // Sonst koennte ein neues Teil eine ID erben, die ein Client noch als altes
    // Modell im Cache hat - es stuende dann an der falschen Stelle.
  }

  /** Alle Bauteile als schlanke Objekte (fuer die Kollision im Raum). */
  public asPlacedPieces() {
    return this.all.map((piece) => ({
      type: piece.type,
      gridX: piece.gridX,
      gridY: piece.gridY,
      gridZ: piece.gridZ,
      rotationY: piece.rotationY,
    }));
  }
}
