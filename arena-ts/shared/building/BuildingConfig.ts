/**
 * Bau-System: Raster, Bauteil-Typen und Einrasten.
 *
 * Ein Rasterfeld ist GRID_SIZE breit. Feld (gx, gy, gz) reicht von
 * gx*GRID_SIZE bis (gx+1)*GRID_SIZE (analog fuer y und z).
 */

import { WORLD } from '../config/GameConfig';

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

/**
 * Wandstaerke in Weltenheiten.
 *
 * Eine Wand ist 4,00 m lang, 4,00 m hoch und 0,28 m duenn. Sie liegt **auf der
 * Zellkante** (siehe `wallEdgeOffset`), nicht in der Zellmitte - nur so
 * schliessen vier Waende + Boden + Dach zu einer dichten 1x1-Box.
 */
export const WALL_THICKNESS = 0.28;

/**
 * Material eines gebauten Bauteils.
 *
 * Es entscheidet nur ueber den **Feuerschaden** (Flamethrower): Holz brennt
 * doppelt so schnell, Metall normal, Festungsstein ist immun. Kugeln und
 * Explosionen behandeln alle drei gleich - deshalb bleibt der Multiplikator
 * in `weapons/FlamethrowerConfig.ts` und nicht in der Waffenstatistik.
 */
export type BuildMaterial = 'wood' | 'metal' | 'stone';

export interface BuildMaterialConfig {
  readonly id: BuildMaterial;
  readonly name: string;
  /** true = Feuer richtet keinen Schaden an (Festungsstein) */
  readonly fireImmune: boolean;
}

export const BUILD_MATERIALS: Readonly<Record<BuildMaterial, BuildMaterialConfig>> = {
  wood: { id: 'wood', name: 'Holz', fireImmune: false },
  metal: { id: 'metal', name: 'Metall', fireImmune: false },
  stone: { id: 'stone', name: 'Festungsstein', fireImmune: true },
};

/**
 * Standardmaterial gebauter Waende.
 *
 * Das Spiel baut Holzwände aus Planken; Festungsstein steht auf der Karte und
 * ist als `stone` markiert. Ein spaeterer Bau-Skin kann das Material waehlen,
 * ohne dass Server oder Tests etwas davon wissen muessen.
 */
export const DEFAULT_BUILD_MATERIAL: BuildMaterial = 'wood';

export function isBuildMaterial(value: unknown): value is BuildMaterial {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(BUILD_MATERIALS, value);
}

export function normalizeBuildMaterial(value: unknown): BuildMaterial {
  return isBuildMaterial(value) ? value : DEFAULT_BUILD_MATERIAL;
}
/**
 * Dicke von Boden und Dach in Weltenheiten.
 *
 * Boden und Dach sind dasselbe Bauteil: 4,00 x 0,25 x 4,00 m, Unterkante auf
 * `baseY`. Ein Dach ist eine Bodenplatte eine Etage hoeher (`gridY + 1`) mit
 * demselben `baseY`.
 */
export const FLOOR_THICKNESS = 0.25;

export const BUILD_PIECES: Readonly<Record<BuildPieceType, BuildPieceConfig>> = {
  // Haltbarkeit gegen die Waffen im Spiel:
  // Blaster 120 DPS, Schrot 144 pro Salve, Pistole 82 DPS, Sniper 105 pro Schuss.
  // 300 HP heissen: 2,5 s Blaster, 3 Schrot-Salven, 17 Pistolentreffer - ein
  // einzelner Treffer reisst keine Wand mehr ein, Deckung ist wirklich Deckung.
  wall: {
    type: 'wall',
    name: 'Wand',
    maxHp: 300,
    width: WALL_THICKNESS,
    height: GRID_SIZE,
    depth: GRID_SIZE,
    color: 0x93a4bd,
  },
  floor: {
    type: 'floor',
    name: 'Boden',
    maxHp: 240,
    width: GRID_SIZE,
    height: FLOOR_THICKNESS,
    depth: GRID_SIZE,
    color: 0x7f8ea8,
  },
  ramp: {
    type: 'ramp',
    name: 'Rampe',
    maxHp: 300,
    width: GRID_SIZE,
    height: GRID_SIZE,
    depth: GRID_SIZE,
    color: 0xa2b1c9,
  },
};

/**
 * Kantenlaengen der Bauteile in einer 4 x 4 x 4 m-Zelle.
 *
 * Boden/Dach 4,00 x 0,25 x 4,00 · Wand 4,00 (lang) x 4,00 (hoch) x 0,28 (dick)
 * · Rampe 4,00 breit, steigt ueber 4,00 m Laenge von `baseY` auf `baseY + 4`.
 * Alles Vielfache von `GRID_SIZE`, damit benachbarte Teile ohne Spalt und ohne
 * Ueberstand schliessen.
 */
export const WALL_LENGTH = GRID_SIZE;
export const WALL_HEIGHT = GRID_SIZE;
export const RAMP_HEIGHT = GRID_SIZE;

/**
 * Dicke der Rampenplatte in Weltenheiten.
 *
 * Die Rampe ist eine duenne Platte, die um 45 Grad gekippt im Feld liegt. Damit
 * ihre **Oberflaeche** genau auf der Ideallinie von `baseY` bis `baseY + 4,0 m`
 * liegt (und damit buendig an Bodenplatten anschliesst), wird sie um
 * `RAMP_SURFACE_OFFSET` unter die Diagonale gelegt.
 */
export const RAMP_PLATE_THICKNESS = 0.3;
/** Senkrechter Versatz der Platten-Oberflaeche ueber ihrer Mittelebene (Y). */
export const RAMP_SURFACE_OFFSET = (RAMP_PLATE_THICKNESS / 2) * Math.cos(Math.PI / 4);

/**
 * Reihenfolge beim Teilwechsel mit **Rechtsklick + Mausrad**.
 *
 * Das Mausrad laeuft genau diese Liste ab: Wand -> Boden -> Rampe -> Wand.
 * Die zuletzt gewaehlte Art bleibt gespeichert (siehe `BuildController`), der
 * naechste Rechtsklick baut sie sofort.
 */
/**
 * Tiefe des Fundament-Sockels auf freiem Hanggelände (Meter).
 *
 * Wand und Rampe reichen damit unter die Standflaeche in den Hang hinein -
 * an einer Boeschung entsteht keine Fuge unter dem Bauteil. Auf flachem
 * Grund oder auf einem Bauteil steckt der Sockel unsichtbar im Boden.
 */
export const FOUNDATION_DEPTH = 1.2;

/**
 * Sichtbares Fundament je Bauteil (Meter unter der Standflaeche).
 *
 * Nur der Client nutzt den Wert: Wand und Rampe reichen damit in Gelände und
 * feste Gebaeudekanten hinein, statt an der Aussenkante eine Fuge zu zeigen.
 * Die Kollisionshoehe bleibt unveraendert (Oberkante = Config-Hoehe).
 */
export const BUILD_FOUNDATION: Readonly<Record<BuildPieceType, number>> = {
  wall: FOUNDATION_DEPTH,
  floor: FLOOR_THICKNESS,
  ramp: FOUNDATION_DEPTH,
};

export const BUILD_ORDER: readonly BuildPieceType[] = ['wall', 'floor', 'ramp'];

export const MAX_PIECES = 240;

/**
 * Turbo-Bau: solange die rechte Maustaste gehalten wird, setzt der Client alle
 * 85 ms das naechste gueltige Feld (rund 12 Teile pro Sekunde).
 *
 * Der erste Auftrag kommt schon beim Druecken (ohne Wartezeit), danach laeuft
 * dieser Takt. Der Server benutzt denselben Wert als Obergrenze, damit nicht
 * jeder zweite Auftrag an der normalen 180-ms-Bremse haengt.
 */
export const TURBO_BUILD_INTERVAL_MS = 85;

/** Wie weich die Bauvorschau zwischen zwei Rasterpunkten nachzieht (ms). */
export const BUILD_PREVIEW_LERP_MS = 60;

/** Einrast-Animation eines frisch platzierten Teils im Client (ms). */
export const BUILD_PIECE_SNAP_MS = 80;

/**
 * Rasterfelder je Richtung: 60 m Halbbreite / 4 m Feld = 15 Felder.
 *
 * Das Raster ist bei 0 verankert (Feld g reicht von g*4 bis (g+1)*4), deshalb
 * geht es von Feld -15 bis Feld 14 - beide Kanten liegen exakt an der
 * Arenakante. Frueher stand hier die 7 der 56-m-Arena; alles jenseits von 28 m
 * wurde als "ausserhalb" abgelehnt.
 */
export const GRID_CELLS_HALF = Math.floor(WORLD.halfSize / GRID_SIZE);
/** Hoechster Feldindex in +X/+Z */
export const GRID_LIMIT_XZ = GRID_CELLS_HALF - 1;

/**
 * Hoechste Bauhoehe ueber dem Nullniveau (Meter).
 *
 * 80 m sind **20 Etagen** - genug fuer Tuerme und lange Rampen-Ketten. Frueher
 * waren es 7 Etagen (28 m); jede groessere Konstruktion galt als "ausserhalb".
 */
export const MAX_BUILD_HEIGHT = 80;
export const GRID_LIMIT_Y = Math.floor(MAX_BUILD_HEIGHT / GRID_HEIGHT);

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

/**
 * Etagenbasis einer Weltkoordinate: 7,4 -> 4 (Etage 1 reicht von 4 bis 8).
 *
 * Das ist die Hoehe, auf der ein Rasterfeld **aufliegt** - dieselbe Zahl, die
 * `findSupport` als Boden vergleicht.
 */
export function groundLevelBase(height: number): number {
  return Math.floor(height / GRID_HEIGHT) * GRID_HEIGHT;
}

/**
 * Anteil der Standhoehe innerhalb ihrer Etage: 7,4 -> 3,4.
 *
 * Das ist `baseY`: der Wert, der zu `gridBase(gridY)` addiert wird. Frueher
 * stand hier die **absolute** Gelaendehoehe - die Etage steckt aber schon in
 * `gridY`, deshalb schwebte jedes Bauteil auf einem Huegel eine Etage (4 m)
 * ueber dem Boden. Mit dem Anteil steht es genau auf dem Gelaende und die
 * naechste Etage vier Meter darueber.
 */
export function groundLevelOffset(height: number): number {
  const offset = height - groundLevelBase(height);
  // Gelaendehoehen sind auf Millimeter gerundet - die Differenz soll es auch sein
  return Math.round(offset * 1000) / 1000;
}

/**
 * `baseY` eines Bauteils: Abstand seiner Standflaeche zur Etagenbasis.
 *
 * Gebaut wird auf der **hoeheren** von zwei Flaechen - dem Gelaende seines
 * Feldes und der Ebene, auf der der Spieler steht. Damit sitzt ein Teil auf
 * einem Plateau-Deck genauso satt auf wie auf einer Wiese, und wer oben auf
 * seiner eigenen Wand steht, baut auf deren Oberkante weiter.
 *
 * Fuer die abwaerts gerichtete Rampe an der Abbruchkante zaehlt nur das
 * Gelaende: sie soll unten ansetzen und zur Kante hinauffuehren, nicht in der
 * Luft haengen.
 */
export function buildBaseOffset(gridY: number, groundY: number, feetY: number): number {
  const stand = Math.max(groundY, feetY);
  const offset = stand - gridBase(gridY);
  return offset > 0 ? Math.round(offset * 1000) / 1000 : 0;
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
  // Das Feld muss komplett in der Welt liegen (Kante bei g*4 bzw. (g+1)*4)
  return (
    gridX >= -GRID_CELLS_HALF &&
    gridX <= GRID_LIMIT_XZ &&
    gridZ >= -GRID_CELLS_HALF &&
    gridZ <= GRID_LIMIT_XZ &&
    gridY >= 0 &&
    gridY <= GRID_LIMIT_Y
  );
}
