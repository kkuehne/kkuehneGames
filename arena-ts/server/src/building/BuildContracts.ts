import type {
  BuildMaterial,
  BuildPieceType,
} from '@arena/shared/building/BuildingConfig';
import type { BuildAim } from '@arena/shared/building/BuildSnapping';

import type { BuildingPiece } from './BuildingPiece.ts';

/**
 * BuildContracts - Auftrag, Ablehnung und Ergebnis des Bauens.
 *
 * Aus BuildingSystem.ts ausgelagert (AGENTS.md §2). Die Typen beschreiben nur
 * den Vertrag zwischen Raum, Bau-System und Tests; die Logik bleibt dort.
 */

export interface BuildRequest {
  type: BuildPieceType;
  /** Werkstoff der Wand (Standard Holz; Festungsstein ist feuerfest) */
  material?: BuildMaterial;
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
